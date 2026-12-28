"""Read bounded 1C XLS files, never run spreadsheet formulas. No mailbox writes."""
import hashlib
import io
import json
import re
import os
import ssl
import imaplib
import email.policy
import zipfile
from email.parser import BytesParser
import urllib.request
from base64 import b64encode
from datetime import date
from decimal import Decimal
from email.utils import parseaddr
from email.utils import parsedate_to_datetime
from datetime import datetime, timedelta, timezone
import xlrd

MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()
MAX_BYTES = 5 * 1024 * 1024

def clean(value):
    return ' '.join(str(value).split())

def rub(value):
    s = clean(value).replace(' ', '').replace(',', '.')
    if s in ('', '-', '—'):
        return 0
    if not re.fullmatch(r'-?\d{1,13}(?:\.\d{1,4})?', s):
        raise ValueError('Некорректная сумма')
    return int(round(Decimal(s)*100))

def parse_xls(raw):
    if not 512 <= len(raw) <= MAX_BYTES:
        raise ValueError('Размер')
    if raw.startswith(b'PK\x03\x04'):
        import openpyxl
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            if len(z.infolist()) > 100 or sum(e.file_size for e in z.infolist()) > 24*1024*1024:
                raise ValueError('Размер книги')
            if any(e.filename.endswith('.bin') for e in z.infolist()):
                raise ValueError('Вложенный код')
        doc = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True, keep_links=False)
        try:
            if len(doc.worksheets)!=1:
                raise ValueError('Листы')
            sheet = doc.worksheets[0]
            rows = [[x if x is not None else '' for x in row] for row in
                    sheet.iter_rows(values_only=True, max_col=80, max_row=min(sheet.max_row or 35001,35001))]
            if not 14 <= len(rows) <= 35000:
                raise ValueError('Строки')
        finally:
            doc.close()
    else:
        if not raw.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
            raise ValueError('Формат')
        doc = xlrd.open_workbook(file_contents=raw, on_demand=True)
        try:
            if doc.nsheets != 1:
                raise ValueError('Листы')
            sh = doc.sheet_by_index(0)
            if not (16 <= sh.ncols <= 80 and 14 <= sh.nrows <= 35000):
                raise ValueError('Структура')
            rows = [sh.row_values(i) for i in range(sh.nrows)]
        finally:
            doc.release_resources()
    def one(items, field):
        if len(items) != 1:
            raise ValueError('Проверить поле: '+field)
        return items[0]
    if 'акт сверки' not in clean(rows[0][0]).lower():
        raise ValueError('Другой отчёт')
    title = one([clean(row[0]) for row in rows if clean(row[0]).lower().startswith('между ')], 'стороны')
    dates=[]
    for row in rows[:10]:
        m=re.search(r'в период с (\d{1,2}) ([а-я]+) (\d{4}) г?\.? по (\d{1,2}) ([а-я]+) (\d{4})',clean(row[0]).lower())
        if m:
            dates.append(m.groups())
    dates=one(dates,'период')
    first,last = [date(int(y), MONTHS.index(m)+1, int(d)) for d,m,y in (dates[:3],dates[3:])]
    if last < first:
        raise ValueError('Неверный период')
    def company(v):
        entry = clean(v)
        m = re.match(r'^(.+?),\s*УНП\s*([0-9]{9})\b',entry)
        if not m:
            raise ValueError('Нет УНП')
        return clean(m[1]),m[2]
    footer = one([r for r in rows if 'УНП' in clean(r[0]) and 'УНП' in clean(r[11])], 'УНП обеих сторон')
    org,org_id = company(footer[0])
    name,tax_id = company(footer[11])
    if org_id == tax_id or title != 'между '+org+' и '+name:
        raise ValueError('Заголовок не совпадает с реквизитами')
    if not any(clean(r[7])==org and clean(r[13])==name for r in rows):
        raise ValueError('Проверить стороны акта')
    currencies = {m[1] for r in rows if (m:=re.search(r'в валюте ([A-Z]{3})',clean(r[0])))}
    if currencies != {'BYN'}:
        raise ValueError('Проверить валюту')
    def totals(needle):
        r = one([r for r in rows if clean(r[1]).casefold()==needle], needle)
        d,c,cd,cc = [rub(r[i]) for i in (10,12,14,15)]
        if (d,c)!=(cc,cd):
            raise ValueError('Расхождение данных сторон')
        return d,c
    opening,closing = totals('сальдо начальное'),totals('сальдо конечное')
    debit,credit = totals('обороты за период')
    if opening[0]-opening[1]+debit-credit != closing[0]-closing[1]:
        raise ValueError('Не сходится сальдо')
    return dict(name=name,tax=tax_id,org=org,orgTax=org_id,start=str(first),end=str(last),
                debit=debit,credit=credit,balance=closing[0]-closing[1],currency='BYN')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def rpc(**args):
    base = os.environ['SUPABASE_URL'].strip().rstrip('/')
    key = os.environ['SUPABASE_KEY'].strip()
    if not base.startswith('https://'):
        raise ValueError('CRM endpoint')
    req = urllib.request.Request(base + '/rest/v1/rpc/crm_vt_import_v1',
                                 data=json.dumps({'payload': args}).encode(),
                                 headers={'apikey': key, 'Authorization': 'Bearer '+key,
                                          'Content-Type': 'application/json'})
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as response:
        return json.load(response)


def trusted(msg, sender):
    if parseaddr(str(msg['From']))[1].lower() != sender or len(msg.get_all('From', [])) != 1:
        return False
    if not re.match(r'^Акты сверок для CRM(?:\s|$)', clean(msg['Subject']), re.I):
        return False
    auth = clean(msg.get('Authentication-Results', '')).lower()
    domain = re.escape(sender.split('@')[-1])
    return bool(auth.startswith('mx.google.com;') and (
        re.search(r'\bdmarc=pass\b[^;]*header\.from=' + domain + r'(?:[ ;]|$)', auth)
        or (re.search(r'\bspf=pass\b[^;]*smtp\.mailfrom=' + re.escape(sender) + r'(?:[ ;]|$)', auth)
            and re.search(r'\bdkim=pass\b[^;]*header\.(?:i|d)=[^; ]*@?' + domain + r'(?:[ ;]|$)', auth))))


def import_part(msg, part, config, key):
    raw = part.get_payload(decode=True)
    row = parse_xls(raw)
    if row['orgTax'] != config['org']:
        raise ValueError('Организация')
    sent = parsedate_to_datetime(str(msg['Date']))
    if not sent.tzinfo or sent > datetime.now(timezone.utc) + timedelta(minutes=10):
        raise ValueError('Дата письма')
    digest = hashlib.sha256(raw).hexdigest()
    result = rpc(**row, sha=digest, mail=key, sent=sent.isoformat(), size=len(raw),
                 source=config['sender'], subject=clean(msg['Subject'])[:230], xls=b64encode(raw).decode())
    if result.get('sha') != digest:
        raise ValueError('CRM')
    return result['status']


def checked(reply):
    status, data = reply
    if status != 'OK' or not data:
        raise RuntimeError('IMAP')
    return data


def main():
    config = rpc(mode='source')
    seen = set(rpc(mode='seen')['ids'])
    counts = dict(added=0, review=0, duplicate=0, errors=0)
    with imaplib.IMAP4_SSL('imap.gmail.com', ssl_context=ssl.create_default_context(), timeout=45) as box:
        box.login(os.environ['IMAP_USER'].strip(), ''.join(os.environ['IMAP_PASS'].split()))
        checked(box.select('INBOX', readonly=True))
        since = (date.today()-timedelta(days=60)).strftime('%d-%b-%Y')
        search = 'from:'+config['sender']+' subject:"Акты сверок для CRM" has:attachment'
        box.literal = search.encode('utf-8')
        ids = checked(box.uid('search', 'CHARSET', 'UTF-8', 'SINCE', since, 'X-GM-RAW'))[0].split()
        print('Matching envelopes:', len(ids), flush=True)
        for uid in reversed(ids):
            # Fetch just the envelope until the sender and subject have been checked.
            meta = checked(box.uid('fetch', uid, '(X-GM-MSGID RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT AUTHENTICATION-RESULTS)])'))[0]
            key = format(int(re.search(rb'X-GM-MSGID (\d+)', meta[0])[1]), 'x')
            if key in seen:
                counts['duplicate'] += 1
                continue
            if not trusted(BytesParser(policy=email.policy.default).parsebytes(meta[1]), config['sender']):
                counts.setdefault('ignored', 0)
                counts['ignored'] += 1
                continue
            if int(re.search(rb'RFC822.SIZE (\d+)', meta[0])[1]) > 36*1024*1024:
                counts['errors'] += 1
                continue
            raw = checked(box.uid('fetch', uid, '(BODY.PEEK[])'))[0][1]
            message = BytesParser(policy=email.policy.default).parsebytes(raw)
            if not trusted(message, config['sender']):
                counts['errors'] += 1
                continue
            parts = [p for p in message.walk() if not p.is_multipart() and
                     (p.get_content_disposition()=='attachment' or
                      (p.get_filename() or '').lower().endswith(('.xls','.xlsx')))]
            if not parts:
                counts['errors'] += 1
            for index, part in enumerate(parts):
                part_key = key if len(parts)==1 else key+'.'+str(index)
                if part_key in seen:
                    continue
                try:
                    counts[import_part(message, part, config, part_key)] += 1
                except (ValueError, KeyError, TypeError, IndexError, xlrd.XLRDError, zipfile.BadZipFile):
                    counts['errors'] += 1
    print(counts, rpc(mode='batch', issues=counts['errors']))
    if counts['errors']:
        raise SystemExit('Проверьте формат вложений в CRM')


if __name__ == '__main__':
    main()
