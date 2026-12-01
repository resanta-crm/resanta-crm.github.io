"""Read the branch total and channel amounts from a complete Vitebsk 1C report."""

import hashlib
import io
import re
from datetime import date
from decimal import Decimal
from zoneinfo import ZoneInfo

import openpyxl

from triovist_import_core import dec, is_triovist, money, norm_name, parse_month_header


FIELD_MANAGERS = {"руднев", "ачинович", "шкуран"}
IMVBRB_NAMES = {"имвбрб", "имвбрбооо", "оооимвбрб"}
MINSK = ZoneInfo("Europe/Minsk")


def parse_vitebsk_cut(content, sent):
    """Return one month-to-date cut, or None for a different report scope."""
    workbook = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    try:
        rows = workbook.active.iter_rows(values_only=True)
        metadata = []
        for _ in range(14):
            headings = next(rows, ())
            if headings and norm_name(headings[0]) == "контрагент":
                break
            metadata.append(headings)
        else:
            return None

        texts = [str(value).strip() for row in metadata for value in row if value is not None]
        if not any(norm_name(x) == "валоваяприбыльпредприятияbyn" for x in texts):
            return None
        if not any(norm_name(x) == "данныепродажввалютереглучетасндс" for x in texts):
            return None
        filters = [i for i, row in enumerate(metadata) if row and norm_name(row[0]) == "отбор"]
        if len(filters) != 1:
            return None
        selections = [norm_name(x) for row in metadata[filters[0]:] for x in row if x is not None]
        if sorted(x for x in selections if x) != ["отбор", "подразделениевгруппеизспискавитебск"]:
            return None
        period = next((re.fullmatch(r"Период:\s*(\d{2})\.(\d{2})\.(\d{4})\s*[-–—]\s*(\d{2})\.(\d{2})\.(\d{4})", x) for x in texts if x.startswith("Период:")), None)
        if not period:
            return None
        d1, m1, y1, d2, m2, y2 = map(int, period.groups())
        first, end = date(y1, m1, d1), date(y2, m2, d2)
        cut = min(end, sent.astimezone(MINSK).date())
        if first.day != 1 or cut < first or first.replace(day=1) != end.replace(day=1):
            return None

        labels = next(rows, ())
        if not labels or norm_name(labels[0]) not in {"номенклатура", "номенклатураартикул"}:
            return None
        revenue_cols = [i for i, label in enumerate(labels) if norm_name(label) == "выручка"]
        year_month = first.isoformat()
        month_cols = [i for i, label in enumerate(headings) if parse_month_header(label) == year_month]
        if len(month_cols) == 1 and month_cols[0] + 1 in revenue_cols:
            total_col = month_cols[0] + 1
        elif not month_cols and len(revenue_cols) == 1:
            total_col = revenue_cols[0]
        else:
            return None
        manager_cols = [i for i in revenue_cols if i > total_col]
        field_cols = [i for i in manager_cols if str(headings[i - 1] or "").strip().lower().split(" ", 1)[0] in FIELD_MANAGERS]

        total_row = None
        triovist = Decimal("0")
        imvbrb = Decimal("0")
        for row in rows:
            label = norm_name(row[0])
            if label == "итого":
                if total_row is not None:
                    return None
                total_row = row
            elif is_triovist(row[0]):
                triovist += dec(row[total_col])
            elif label in IMVBRB_NAMES:
                imvbrb += dec(row[total_col])
        if total_row is None or total_row[total_col] in (None, ""):
            return None
        amount = money(dec(total_row[total_col]))
        field = None
        # A manager can be absent from an operational file when they have no
        # rows. Count that as zero only if the manager columns cover the total.
        if manager_cols and money(sum((dec(total_row[i]) for i in manager_cols), Decimal("0"))) == amount:
            field = money(sum((dec(total_row[i]) for i in field_cols), Decimal("0")))
        return {
            "p_day": cut.isoformat(),
            "p_source_at": sent.isoformat(),
            "p_total": format(amount, "f"),
            "p_field": format(field, "f") if field is not None else None,
            "p_triovist": format(money(triovist), "f"),
            "p_imvbrb": format(money(imvbrb), "f"),
            "p_source_sha256": hashlib.sha256(content).hexdigest(),
        }
    finally:
        workbook.close()
