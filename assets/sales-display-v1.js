(function (w) {
 'use strict';
 const numeric = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
 const integers = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:0, signDisplay:'exceptZero'});
 const decimals = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:1, signDisplay:'exceptZero'});
 const unsignedIntegers = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:0});
 const amount = value => numeric(value) ? unsignedIntegers.format(Math.abs(Number(value))<0.5?0:Number(value)) : '—';
 function laterFirst(first, second) {
  const end = p => String(p?.to_date || p?.to || p?.month || '');
  const start = p => String(p?.from_date || p?.from || p?.month || '');
  return end(first) === end(second) ? start(first) >= start(second) : end(first) > end(second);
 }
 function difference(first, second, firstPeriod, secondPeriod) {
  if (!numeric(first) || !numeric(second)) return null;
  const [later, earlier] = laterFirst(firstPeriod, secondPeriod) ? [Number(first), Number(second)] : [Number(second), Number(first)];
  const delta = Math.round((later - earlier) * 100) / 100;
  return {delta, rate: earlier > 0 ? delta / earlier * 100 : null};
 }
 function mark(value, formatted) {
  if (!numeric(value) || Number(value) === 0) return formatted;
  const up = Number(value) > 0;
  return '<span class="crm-sales-trend" data-sales-trend="' + (up ? 'up' : 'down') + '">' +
   '<span aria-hidden="true">' + (up ? '↑' : '↓') + '</span> ' + formatted + '</span>';
 }
 function growth(rate) {
  return numeric(rate) ? mark(rate, decimals.format(Number(rate)) + '%') : '—';
 }
 function amountChange(delta) {
  return numeric(delta) ? mark(delta, integers.format(Number(delta))) : '—';
 }
 w.crmSalesDisplay = Object.freeze({amount, laterFirst, difference, growth, amountChange});
})(window);
