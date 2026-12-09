const months = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split(' ');
const fieldManagers = new Set(['руднев', 'ачинович', 'шкуран']);
const triovistNames = new Set(['ооотриовист', 'триовистооо', 'триовист']);
const imvbrbNames = new Set(['имвбрб', 'имвбрбооо', 'оооимвбрб']);
const name = value => String(value ?? '').trim().toLowerCase().replaceAll('ё', 'е').replace(/[^0-9a-zа-я]+/g, '');
const localDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Minsk', dateStyle:'short'});

function money(value) {
  const text = String(value ?? '').trim().replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (!text) return 0;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) throw Error('report_bad_amount');
  const number = Number(text);
  if (!Number.isFinite(number)) throw Error('report_bad_amount');
  return number;
}

function cents(number) {
  return Math.sign(number) * Math.round((Math.abs(number) + Number.EPSILON) * 100);
}

function date(year, month, day) {
  const key = year + '-' + month + '-' + day;
  const parsed = new Date(key + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(key) ? key : null;
}

export function parseBranchRows(rows, sentAt) {
  const headingIndex = rows.slice(0, 14).findIndex(row => name(row[0]) === 'контрагент');
  if (headingIndex < 0) return null;
  const header = rows.slice(0, headingIndex);
  const labels = header.flat().filter(value => value != null).map(value => String(value).trim());
  if (!labels.some(label => name(label) === 'валоваяприбыльпредприятияbyn') ||
      !labels.some(label => name(label) === 'данныепродажввалютереглучетасндс')) return null;
  const filters = header.flatMap((row, index) => name(row[0]) === 'отбор' ? [index] : []);
  if (filters.length !== 1) return null;
  const selections = header.slice(filters[0]).flat().map(name).filter(Boolean).sort();
  if (selections.join('|') !== 'отбор|подразделениевгруппеизспискавитебск') return null;

  const match = labels.map(label => label.match(/^Период:\s*(\d{2})\.(\d{2})\.(\d{4})\s*[-–—]\s*(\d{2})\.(\d{2})\.(\d{4})$/)).find(Boolean);
  if (!match) return null;
  const [, d1, m1, y1, d2, m2, y2] = match;
  const start = date(y1, m1, d1), end = date(y2, m2, d2);
  if (!start || !end || d1 !== '01' || m1 !== m2 || y1 !== y2) return null;
  const sentDay = localDay.format(sentAt), cut = end < sentDay ? end : sentDay;
  if (cut < start) return null;

  const heading = rows[headingIndex], columns = rows[headingIndex + 1] ?? [];
  if (!['номенклатура', 'номенклатураартикул'].includes(name(columns[0]))) return null;
  const revenues = columns.flatMap((value, index) => name(value) === 'выручка' ? [index] : []);
  const month = heading.flatMap((value, index) => {
    const [label, year] = String(value ?? '').trim().toLowerCase().split(/\s+/);
    return months[Number(m1) - 1] === label && y1 === year ? [index + 1] : [];
  });
  const totalColumn = month.length === 1 && revenues.includes(month[0]) ? month[0] :
    month.length === 0 && revenues.length === 1 ? revenues[0] : null;
  if (totalColumn === null) return null;

  const details = rows.slice(headingIndex + 2);
  const totals = details.filter(row => name(row[0]) === 'итого');
  if (totals.length !== 1 || totals[0][totalColumn] == null || totals[0][totalColumn] === '') return null;
  const total = totals[0];
  const revenue = cents(money(total[totalColumn]));
  const managers = revenues.filter(index => index > totalColumn);
  const managerSum = cents(managers.reduce((sum, index) => sum + money(total[index]), 0));
  const channel = names => cents(details.reduce(
    (sum, row) => sum + (names.has(name(row[0])) ? money(row[totalColumn]) : 0), 0,
  )) / 100;
  const fields = managers.filter(index => fieldManagers.has(String(heading[index - 1] ?? '').trim().toLowerCase().split(/\s+/)[0]));
  return {
    p_day: cut,
    p_source_at: sentAt.toISOString(),
    p_total: revenue / 100,
    p_field: managers.length && managerSum === revenue ?
      cents(fields.reduce((sum, index) => sum + money(total[index]), 0)) / 100 : null,
    p_triovist: channel(triovistNames),
    p_imvbrb: channel(imvbrbNames),
  };
}
