"""Vitebsk. Process only the selected successful import. No alternate mail transport."""
from collections import Counter
from decimal import Decimal
from hashlib import sha256
from datetime import datetime, date, timezone, timedelta
from io import BytesIO
from email.utils import parseaddr
import re, os, socket
from pdz_vit_xlsx import sheet

def h(s):return sha256(s.strip().lower().encode()).hexdigest()
def organization_key(value):
    # 1C embeds the company in a trading point description. Keep the exact key for totals.
    match = re.fullmatch(r'ТТ,\s*([^,]+),\s*Беларусь,\s*[^\r\n]+', value.strip(), re.I)
    if not match:
        return None
    org = match.group(1).strip()
    if not re.search(r' (?:ООО|ОАО|ЗАО|ОДО|ИООО|СООО|ЧТПУП|ЧТУП|ЧУП|УП|ЧПУП|ЧПТУП)$', org, re.I):
        return None
    return h(org)[:24]

def day(s):return datetime.strptime(s,'%d.%m.%Y').date()
def cents(s):
    v=Decimal(s or '0')*100
    if not v.is_finite() or v!=v.to_integral_value() or v<0:raise ValueError('amount')
    return int(v)
def normalized_sheet(file):
    rows=list(sheet(file))
    # Two layouts from the verified 28 and 29 December 1C exports.
    if any(r.get('O')=='Дата платежа' for r in rows):
        shift={chr(65+i):chr(66+i) for i in range(13,26)}
        shift.update({'Z':'AA','AA':'AB','AB':'AC','AC':'AD','AD':'AE'})
        start,=[i for i,r in enumerate(rows) if r.get('O')=='Дата платежа']
        for i in range(start,len(rows)):
            if any(k not in shift and k not in 'ABCDEFGHI' for k in rows[i]):
                raise ValueError('unexpected column')
            rows[i]={shift.get(k,k):v for k,v in rows[i].items()}

    return rows

def parse(file,expect,refs):
    rows=normalized_sheet(file)
    dates=[day(r['D'].split(': ')[1]) for r in rows if r.get('D','').startswith('Дата отчета: ')]
    if dates!=[expect] or not any('BYN' in r.get('A','') for r in rows):raise ValueError('date/currency')
    start,=[i for i,r in enumerate(rows) if r.get('P')=='Дата платежа']
    if (rows[start+1].get('B'),rows[start+1].get('Q'),rows[start+2].get('Q'),rows[start+2].get('S'),rows[start+2].get('U'))!=('Клиент','Долг клиента','Всего','Просрочено','Дней'):raise ValueError('headers')
    if rows[-1].get('A')!='Итого':raise ValueError('truncated')
    groups=[];client=None;mgr=None;lines=[];counts=Counter()
    for r in rows[start+3:-1]:
        if not r:continue
        if not r.get('I'):
            if r.get('B'):
                if not mgr:raise ValueError('group order')
                client=r['B']
                groups.append([cents(r.get('Q')),cents(r.get('S')),0,0])
            else:
                owner=r.get('A','').strip()
                mgr=h(owner.split(' ')[0])[:20]
                if mgr in refs['mgr'] and refs['mgr'][mgr]!=h(owner)[:20]:raise ValueError('manager identity')
                client=None
            continue
        if not client or not mgr:raise ValueError('owner missing')
        bal,late=cents(r.get('Q')),cents(r.get('S'))
        groups[-1][2]+=bal;groups[-1][3]+=late
        if mgr not in refs['mgr']:continue
        if not r['I'].startswith('Реализация товаров и услуг '):
            if bal:raise ValueError('undated receivable')
            continue
        if not bal:
            counts['not_receivable']+=1
            continue
        number,ts=r['I'].rsplit(' от ',1)
        stamp=datetime.strptime(ts,'%d.%m.%Y %H:%M:%S')
        due=day(r['P'])
        delta=(expect-due).days
        if (int(r.get('U','0'))!=max(0,delta)) or late!=(bal if delta>0 else 0):
            counts['timing_discrepancy']+=1
            timing=False
        else:timing=True
        name=h(client)[:24]
        valid=True
        if not re.fullmatch(r'[0-9A-Za-zА-Яа-я-]+',number.split()[-1]) or stamp.date()>expect or due<stamp.date():raise ValueError('document')
        doc=h(number+'|'+stamp.isoformat())[:32]
        lines.append(dict(doc=doc,number=h(number)[:26],code=number.split()[-1],issued=stamp.date().isoformat(),label=name,org_key=organization_key(client),manager=mgr,
            eligible=valid and timing,due=due.isoformat(),balance=bal,delta=delta))
    for k,i in [('Q',0),('S',1)]:
        if sum(g[i] for g in groups)!=cents(rows[-1].get(k)) or any(g[i]!=g[i+2] for g in groups):raise ValueError('group totals '+k)
    if not lines or {r['manager'] for r in lines}!=set(refs['mgr']):raise ValueError('missing managers')
    # One row per document in observed files. Repeated lines need a verified installment ID.
    numbers=Counter(r['number'] for r in lines)
    for r in lines:
        if numbers[r['number']]>1:
            counts['unconfirmed_terms']+=1
            r['eligible']=False
    return lines

def reconcile(book,dt,managers,imported):
    docs=parse(BytesIO(book),dt,{'mgr':managers})
    expected=Counter()
    for doc in docs:
        if doc['delta']>0:
            expected[doc['manager'],doc['label']]+=doc['balance']
    actual=Counter()
    for item in imported:
        actual[h(item['manager_name'].split(' ')[0])[:20],h(item['client_name'])[:24]]+=cents(str(item['debt_overdue']))
    if not expected or actual!=expected:raise ValueError('CRM reconciliation')
    return docs

def validate_preview(preview):
    # The DB enforces both pilot quotas only on directors' escalations.
    # A busy day for managers must not abort the entire workbook.
    if 2*preview['pairs']>15 or preview['posted']!=0:
        raise RuntimeError('VIT_PDZ quota')


def main():
    socket.setdefaulttimeout(max(15,min(180,int(os.environ.get("FINANCE_SOCKET_TIMEOUT_SECONDS","45")))))
    import import_pdz_safe_v23411 as compat
    base=compat.base
    safe=compat.safe
    import requests
    url=base.SUPABASE_URL.rstrip('/')+'/rest/v1/rpc/vit_pdz_chat_v1'
    def publish(payload):
        response=requests.post(url,headers=base._api_headers(),json=payload,timeout=60)
        if response.status_code!=200:raise RuntimeError('VIT_PDZ_RPC '+str(response.status_code))
        return response.json()
    # Use the same MIME attachment as the original parser; never persist files on the runner.
    selected={}
    original=base.find_xlsx_in_email
    writer=base.replace_debt_table
    def write_and_keep(rows,report_date,source_message_at):
        result=writer(rows,report_date,source_message_at)
        base.IMPORT_CONTEXT['chat_rows']=rows
        return result
    base.replace_debt_table=write_and_keep
    def capture(msg):
        filename,book=original(msg)
        if book and base.SUBJECT_MARKER.lower() in safe.decode_text(msg.get('Subject')).lower():
            sent=base.normalize_message_date(msg.get('Date'))
            selected.setdefault(sent,[]).append((book,h(parseaddr(msg.get('From',''))[1])))
        return filename,book
    base.find_xlsx_in_email=capture
    try:
        compat.main()
    finally:
        base.find_xlsx_in_email=original
        base.replace_debt_table=writer
    ctx=base.IMPORT_CONTEXT
    dt=date.fromisoformat(ctx['report_date'])
    sent=datetime.fromisoformat(ctx['source_message_at'])
    now=datetime.now(timezone(timedelta(hours=3)))
    if dt!=now.date() or not 9<=now.hour<20:
        print('VIT_PDZ: outside current report window');return
    if sent<now-timedelta(hours=4):
        print('VIT_PDZ: waiting for fresh report');return
    if not selected or sent!=max(selected) or len(selected[sent])!=1:
        raise RuntimeError('VIT_PDZ source revision')
    book,sender=selected[sent][0]
    params=dict(p_day=dt.isoformat(),p_source=sent.isoformat(),p_sender=sender)
    cfg=publish(dict(params,p_docs=None,p_live=False))
    if cfg.get('state')=='done':print('VIT_PDZ already processed');return
    docs=reconcile(book,dt,cfg['owners'],ctx['chat_rows'])
    params['p_docs']=docs
    preview=publish(dict(params,p_live=False))
    if preview.get('state')=='done':return
    validate_preview(preview)
    print('VIT_PDZ preview',preview)
    print('VIT_PDZ',publish(dict(params,p_live=True)))

if __name__=='__main__':
    main()
