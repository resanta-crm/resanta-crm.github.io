#!/usr/bin/env python3
"""Import dedicated 1C reports for financial warehouse overlimit (Vitebsk)."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo
import hashlib
import io
import re
import email
import openpyxl

from import_warehouse_cost import connect_mail, select_box, excel_attachments, decode, msg_date, norm, req, log

PERIOD = re.compile(r'(\d{1,2})\.(\d{1,2})\.(\d{4})\s*[-–—]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})')


def money(value):
    if value is None or isinstance(value, bool):
        raise ValueError('Отсутствует числовой итог')
    try:
        result = Decimal(str(value).replace('\xa0', '').replace(' ', '').replace(',', '.'))
    except InvalidOperation as exc:
        raise ValueError('Некорректный числовой итог') from exc
    if not result.is_finite():
        raise ValueError('Некорректный числовой итог')
    return str(result.quantize(Decimal('0.01')))


def report_kind(subject):
    title = norm(subject)
    if 'себестоимость реализации для crm' in title or 'себестоимость реализации для срм' in title:
        return 'realization'
    if 'начальный остаток для crm rub' in title or 'начальный остаток для срм rub' in title:
        return 'opening'
    return None


def parse_report(blob, subject, filename, sent):
    kind = report_kind(subject)
    if not kind:
        raise ValueError('Неизвестный тип отчёта')
    book = openpyxl.load_workbook(io.BytesIO(blob), read_only=True, data_only=True)
    try:
        rows = list(book.active.values)
    finally:
        book.close()
    head = ' | '.join(str(v) for row in rows[:12] for v in row if v is not None)
    lower = norm(head)
    if kind == 'realization' and 'валовая прибыль предприятия' not in lower:
        raise ValueError('Ожидался отчёт «Валовая прибыль предприятия»')
    if kind == 'opening' and 'себестоимость товаров организаций' not in lower:
        raise ValueError('Ожидался отчёт «Себестоимость товаров организаций»')
    currency_match = re.search(r'\((BYN|RUB)\)', head, re.I)
    if not currency_match:
        raise ValueError('В заголовке требуется валюта BYN или RUB')
    currency = currency_match.group(1).upper()
    if kind == 'opening' and currency != 'RUB':
        raise ValueError('Рублёвый остаток должен быть выгружен в RUB')
    if currency == 'RUB' and not re.search(r'\brub\b', subject, re.I):
        raise ValueError('Для источника ЦО RUB требуется отдельная согласованная тема письма с RUB')
    match = PERIOD.search(head)
    if not match:
        raise ValueError('Не найден период 1С')
    d1, m1, y1, d2, m2, y2 = map(int, match.groups())
    start, end = date(y1, m1, d1), date(y2, m2, d2)
    if start.day != 1 or (start.year, start.month) != (end.year, end.month) or end < start:
        raise ValueError('Требуется период с начала выбранного месяца')
    # Reports may be configured through month-end even during the first days of the month.
    end = min(end, sent.astimezone(ZoneInfo('Europe/Minsk')).date())
    if end < start:
        raise ValueError('Дата письма раньше периода отчёта')
    # Explicit Vitebsk selection on the dedicated export prevents accidental use of the company total.
    if 'витебск' not in lower:
        raise ValueError('В шапке отчёта нужен отбор по филиалу Витебск')
    if kind == 'realization':
        headers = [(idx, row) for idx, row in enumerate(rows[:30]) if any(norm(v) == 'себестоимость товаров' for v in row)]
        if len(headers) != 1:
            raise ValueError('Требуется единственная колонка «Себестоимость товаров»')
        idx, header = headers[0]
        cost_cols = [i for i, v in enumerate(header) if norm(v) == 'себестоимость товаров']
        qty_cols = [i for i, v in enumerate(header) if norm(v) == 'количество']
        if len(cost_cols) != 1 or len(qty_cols) != 1:
            raise ValueError('Выгрузите итог по филиалу, без повторных колонок менеджеров')
        total_rows = [r for r in rows[idx+1:] if norm(r[0]) in ('итого','всего')]
        if len(total_rows) != 1:
            raise ValueError('Не найден единственный общий итог')
        row = total_rows[0]
        amount, quantity = money(row[cost_cols[0]]), money(row[qty_cols[0]])
    else:
        # The existing 1C warehouse format explicitly labels its opening cost and count.
        indices = [i for i, row in enumerate(rows[:30]) if norm(row[0]) == 'артикул' and norm(row[1]) == 'номенклатура']
        if len(indices) != 1 or indices[0]<1:
            raise ValueError('Не найдена шапка склада')
        idx = indices[0]
        if 'начальный остаток' not in norm(rows[idx-1][5]) or norm(rows[idx][5])!='количество' or norm(rows[idx][7])!='себестоимость':
            raise ValueError('Не подтверждены колонки начального остатка')
        totals = [r for r in rows[idx+1:] if norm(r[0]) == 'ресамент ооо']
        if len(totals)!=1:
            raise ValueError('Не найден единый итог Ресамент ООО')
        amount, quantity = money(totals[0][7]), money(totals[0][5])
    return dict(report_month=start.isoformat(), report_through=end.isoformat(), currency=currency,
                kind=kind, amount=amount, quantity=quantity, source_file=filename,
                source_at=sent.isoformat(), source_id=hashlib.sha256(blob + end.isoformat().encode()).hexdigest(),
                basis='local_1c' if currency=='BYN' else 'co_rub',
                note='Автоматическая выгрузка 1С, отбор Витебск. Итог по всему филиалу.')


def main():
    mail = connect_mail()
    try:
        select_box(mail)
        candidates = set()
        for word in ('CRM', 'RUB'):
            status, data = mail.uid('search', None, 'SINCE', (datetime.now(timezone.utc)-timedelta(days=14)).strftime('%d-%b-%Y'), 'SUBJECT', word)
            if status != 'OK':
                raise RuntimeError('Не удалось найти отчёты перелимита')
            candidates.update((data[0] or b'').split())
        # Read headers only; fetch attachments just for the dedicated report subjects.
        subjects = []
        ordered = sorted(candidates, key=int, reverse=True)
        for offset in range(0, len(ordered), 75):
            batch = b','.join(ordered[offset:offset+75]).decode()
            status, data = mail.uid('fetch', batch, '(UID BODY.PEEK[HEADER.FIELDS (SUBJECT DATE)])')
            if status != 'OK':
                raise RuntimeError('Не удалось получить заголовки отчётов')
            for part in data or []:
                if not isinstance(part, tuple):
                    continue
                uid = re.search(rb'UID (\d+)', part[0])
                if not uid:
                    continue
                msg = email.message_from_bytes(part[1])
                subject = decode(msg.get('Subject'))
                if report_kind(subject):
                    subjects.append((msg_date(msg.get('Date')), uid.group(1), subject))
        if not subjects:
            log('Специальные отчёты себестоимости реализации и начального остатка RUB ещё не поступили.')
            return
        successes = set()
        for sent, uid, subject in sorted(subjects, reverse=True):
            status, data = mail.uid('fetch', uid, '(BODY.PEEK[])')
            if status!='OK':
                continue
            raw = next((part[1] for part in data if isinstance(part,tuple)),None)
            if not raw:
                continue
            for filename, blob in excel_attachments(email.message_from_bytes(raw)):
                try:
                    fact = parse_report(blob, subject, filename, sent)
                    key = (fact['report_month'],fact['currency'],fact['kind'])
                    req('POST','warehouse_overlimit_sources_v1',[fact],{'on_conflict':'report_month,currency,kind,source_id'},'resolution=ignore-duplicates,return=minimal')
                    successes.add(key)
                    log(f"Перелимит: {key}: {fact['amount']} · по {fact['report_through']}")
                except ValueError as exc:
                    log(f'Отчёт отклонён ({filename}): {exc}')
        if not successes:
            raise RuntimeError('Не найдено ни одного корректного специального отчёта')
    finally:
        mail.logout()


if __name__ == '__main__':
    main()
