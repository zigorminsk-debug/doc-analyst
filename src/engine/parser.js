'use strict';

/**
 * Чисто текстовое извлечение пунктов из документов.
 * Не зависит от Electron: используется и в тестах (node --test), и в main-процессе.
 */

const POINTS = [
  { id: 'supplier', title: 'Поставщик' },
  { id: 'buyer', title: 'Покупатель' },
  { id: 'number', title: 'Номер договора' },
  { id: 'date', title: 'Дата договора' },
  { id: 'subject', title: 'Предмет договора' },
  { id: 'validity', title: 'Срок действия' },
  { id: 'start_date', title: 'Начало действия' },
  { id: 'end_date', title: 'Окончание действия' },
  { id: 'amount', title: 'Сумма договора' },
  { id: 'payment', title: 'Условия оплаты' },
  { id: 'penalties', title: 'Ответственность / штрафы' }
];

const TEXT_EXTS = new Set(['.txt', '.text', '.md', '.markdown', '.csv', '.json', '.html', '.htm', '.log', '.xml', '.docx', '.xlsx']);
const PDF_EXT = '.pdf';
const DOCX_EXT = '.docx';
const XLSX_EXT = '.xlsx';

const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function collapse(s) {
  if (s == null) return null;
  const value = String(s).replace(/\s+/g, ' ').trim();
  return value || null;
}

function trimValue(s, max) {
  const v = collapse(s);
  if (!v) return null;
  if (v.length <= max) return v;
  return v.slice(0, max - 1).trimEnd() + '…';
}

function isValidDateParts(d, m, y) {
  const dd = parseInt(d, 10);
  const mm = parseInt(m, 10);
  const yy = parseInt(y, 10);
  if (isNaN(dd) || isNaN(mm) || isNaN(yy)) return null;
  if (mm < 1 || mm > 12) return null;
  if (dd < 1 || dd > 31) return null;
  const year = yy < 100 ? yy + 2000 : yy;
  if (year < 1990 || year > 2100) return null;
  return `${String(dd).padStart(2, '0')}.${String(mm).padStart(2, '0')}.${year}`;
}

/** Все даты в тексте вида DD.MM.YYYY (или DD-MM-YY) с позицией. */
function extractDates(text) {
  const out = [];
  const re = /(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{2,4})/g;
  for (const m of String(text).matchAll(re)) {
    const v = isValidDateParts(m[1], m[2], m[3]);
    if (v) out.push({ value: v, index: m.index });
  }
  return out;
}

/** Дата «от 01.02.2026» — ближайшая к слову «от». */
function extractDate(text) {
  let m = String(text).match(/(?:договор|контракт|соглашение)[^\n\d]{0,40}?от\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/i);
  if (!m) m = String(text).match(/от\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/i);
  if (!m) {
    const dates = extractDates(text);
    return dates.length ? dates[0].value : null;
  }
  const parts = m[1].split(/[.\-\/]/);
  return isValidDateParts(parts[0], parts[1], parts[2]);
}

/** Номер договора: «Договор № 12/2026 от ...» или «№ 12-2026». */
function extractNumber(text) {
  let m = String(text).match(/(?:договор|контракт|соглашение)[^\d\n]{0,30}?№\s*([\p{L}\p{N}.\-/]{2,40})/iu);
  if (!m) m = String(text).match(/№\s*([\p{L}\p{N}.\-/]{2,40})/iu);
  if (!m) return null;
  const v = trimValue(m[1].replace(/^[\s№:.\-]+/, ''), 60);
  if (!v) return null;
  return v.replace(/[.\-\/\s]+$/, '');
}

const SUPPLIER_ROLE = /(поставщик|продавец)/i;
const BUYER_ROLE = /(покупатель|покупатель|заказчик)/i;

const COMPANY_RE = /(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|ЧОУ|НКО)\s*(?:«[^»]{2,120}»|"[^"]{2,120}"|[А-ЯЁA-Za-z][\w\s\-,.]{2,90})/i;

/** Все компании в тексте (по порядку появления, без дублей). */
function findAllCompanies(text) {
  const seen = new Set();
  const out = [];
  for (const m of String(text).matchAll(/(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|ЧОУ|НКО)\s*(?:«[^»]{2,120}»|"[^"]{2,120}"|[А-ЯA-Za-z][\w\s\-,.]{2,90})/ig)) {
    const v = normalizeName(collapse(m[0]));
    if (v && !seen.has(v)) { seen.add(v); out.push(collapse(m[0])); }
  }
  return out;
}

function firstCompanyInLine(line) {
  const companies = findAllCompanies(line);
  return companies.length ? companies[0] : null;
}

/** Правильная розбивка контрагентов: поставщик и покупатель. */
function extractRoles(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let supplier = null;
  let buyer = null;
  for (const ln of lines) {
    if (SUPPLIER_ROLE.test(ln) && !supplier) supplier = firstCompanyInLine(ln);
    if (BUYER_ROLE.test(ln) && !buyer) buyer = firstCompanyInLine(ln);
    if (supplier && buyer) break;
  }
  const companies = findAllCompanies(text);
  if (!supplier) supplier = companies[0] || null;
  if (!buyer) buyer = companies.find(c => normalizeName(c) !== normalizeName(supplier)) || null;
  // не накладываем одну компанию на оба роли
  if (supplier && buyer && normalizeName(supplier) === normalizeName(buyer)) buyer = null;
  return { supplier, buyer };
}

/** Контрагент: фирма «ООО «Ромашка»», «АО ...» и т.п. */
function extractCounterparty(text) {
  const roles = extractRoles(text);
  if (roles.supplier) return roles.supplier;
  if (roles.buyer) return roles.buyer;
  const ent = String(text).match(COMPANY_RE);
  if (ent) {
    let v = collapse(ent[0]);
    v = v.replace(/,\s*$/, '');
    if (v.length >= 4) return trimValue(v, 120);
  }
  const m = String(text).match(/контрагент(?:а|у|ам|ами)?\s*[:：\-]?\s*([^\n.]{3,120})/i);
  if (m) {
    const v = trimValue(m[1], 120);
    const wordOk = /[А-ЯЁA-Za-z]/.test(v);
    if (wordOk) return v;
  }
  return null;
}

/** Предмет договора — вся строка, начинающаяся с ключевого слова. */
function extractSubject(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/предмет/i.test(ln) && ln.length >= 20) {
      return trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 240);
    }
  }
  const m = String(text).match(/(?:стороны\s+договорились|предмет\s*:|цель\s*:)\s*(.{10,240}?)(?:\.|;|\n)/i);
  if (m) return trimValue(m[1], 240);
  return null;
}

/** Сумма: строка с суммой, содержащая цифры и валюту. */
function extractAmount(text, opts) {
  const last = opts && opts.last === true;
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/(сумма|стоимость|цена|оплата|аванс|оплатить|вознагражд)/i.test(ln)) {
      const matches = [...ln.matchAll(/\d[\d\s.,]{0,30}(?:руб(?:лей|ля|ей|я)?|₽|USD|EUR|доллар|евро)/gi)].map(m => m[0]);
      if (matches.length) {
        const pick = last ? matches[matches.length - 1] : matches[0];
        const v = trimValue(pick.replace(/\s+/g, ' '), 90);
        if (v && /\d/.test(v)) return v;
      }
    }
  }
  return null;
}

/** Строка со сроком действия (сырой текст, для отладки). */
function extractValidityLine(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/(?:срок|действ)/i.test(ln) && ln.length >= 15) {
      const v = trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 220);
      if (v) return v;
    }
  }
  return null;
}

/** Парсит продолжительность из строки: «2 года», «12 месяцев», «365 дней». */
function parseDuration(line) {
  const m = String(line || '').match(/(\d+(?:[.,]\d+)?)\s*(год(?:а|ов|у|ам|ом)|мес(?:яца|яц|иев|ят|ец|яц|ев)|дне(?:й|я|й)|неделя|недель|дн)/i);
  if (!m) return null;
  const n = parseFloat(String(m[1]).replace(',', '.'));
  if (isNaN(n) || n <= 0) return null;
  const unit = m[2].toLowerCase();
  if (/год/.test(unit)) return { months: Math.round(n * 12) };
  if (/мес/.test(unit)) return { months: Math.round(n) };
  if (/нед/.test(unit)) return { days: Math.round(n * 7) };
  if (/дн/.test(unit)) return { days: Math.round(n) };
  return null;
}

function addDuration(dateStr, dur) {
  const d = parseDate(dateStr);
  if (!d || !dur) return null;
  if (dur.months) d.setMonth(d.getMonth() + dur.months);
  if (dur.days) d.setDate(d.getDate() + dur.days);
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

function compareDates(a, b) {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  return da.getTime() - db.getTime();
}

/** Парсит строку срока действия и возвращает { start, end }. */
function parseValidityLine(line) {
  const dates = extractDates(line).map(d => d.value);

  // "с ... по ..." / "от ... до ..." / "со ... через ..."
  let m = line.match(/(?:с|от|со)\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})\s*(?:по|до|вплоть\s+до|через|—|–|-|на)\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/i);
  if (m) {
    const start = isValidDateParts(m[1].split(/[.\-\/]/)[0], m[1].split(/[.\-\/]/)[1], m[1].split(/[.\-\/]/)[2]);
    const end = isValidDateParts(m[2].split(/[.\-\/]/)[0], m[2].split(/[.\-\/]/)[1], m[2].split(/[.\-\/]/)[2]);
    if (start && end) return { start, end };
  }

  // "до <дата>" — только конец
  m = line.match(/(?:до|по)\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/i);
  if (m) {
    const end = isValidDateParts(m[1].split(/[.\-\/]/)[0], m[1].split(/[.\-\/]/)[1], m[1].split(/[.\-\/]/)[2]);
    if (end) {
      const earlier = dates.find(dd => compareDates(dd, end) < 0) || null;
      return { start: earlier, end };
    }
  }

  // "с <дата>" — только начало
  m = line.match(/(?:с|от|со)\s*(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/i);
  if (m) {
    const start = isValidDateParts(m[1].split(/[.\-\/]/)[0], m[1].split(/[.\-\/]/)[1], m[1].split(/[.\-\/]/)[2]);
    if (start) {
      const later = dates.find(dd => compareDates(dd, start) > 0) || null;
      return { start, end: later };
    }
  }

  if (dates.length >= 2) return { start: dates[0], end: dates[dates.length - 1] };
  if (dates.length === 1) return { start: dates[0], end: null };
  return { start: null, end: null };
}

/** Начало/конец действия по данным срока действия. */
function extractStartEnd(text) {
  const lines = String(text).split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  for (const ln of lines) {
    if (!/(срок|действ|валид|период|начает|вступает)/i.test(ln)) continue;
    const dates = extractDates(ln);
    const res = parseValidityLine(ln);
    // срок без дат: честные null, не подставляем дату договора как срок
    if (!res.start && !res.end && !dates.length) return { start: null, end: null };
    const duration = parseDuration(ln);
    if (res.start && !res.end && duration) {
      res.end = addDuration(res.start, duration);
    }
    return { start: res.start || null, end: res.end || null };
  }
  // fallback: нет строки со сроком — берём все даты
  const all = extractDates(text);
  if (!all.length) return { start: null, end: null };
  return { start: all[0].value, end: all.length > 1 ? all[all.length - 1].value : null };
}

/** Строка об условиях оплаты. */
function extractPayment(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/предмет/i.test(ln)) continue;
    if (/(оплат|расчёт|расчет|аванс|платёж|платеж|комисси)/i.test(ln)) {
      const v = trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 220);
      if (v && /[А-ЯЁA-Za-z]/.test(v)) return v;
    }
  }
  return null;
}

/** Строка об ответственности/штрафах. */
function extractPenalties(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/(штраф|неустойк|ответственност|пеня|взыскание)/i.test(ln)) {
      const v = trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 220);
      if (v && /[А-ЯЁA-Za-z]/.test(v)) return v;
    }
  }
  return null;
}

/** Все извлечённые пункты для документа. */
function extractAll(text) {
  const result = {};
  const roles = extractRoles(text);
  result.supplier = roles.supplier || null;
  result.buyer = roles.buyer || null;
  // краткая запись «контрагент» для обратной совместимости (совпадение допсоглашений, отображение)
  result.counterparty = roles.supplier || roles.buyer || extractCounterparty(text);
  result.number = extractNumber(text);
  result.date = extractDate(text);
  result.subject = extractSubject(text);
  result.amount = extractAmount(text);
  result.payment = extractPayment(text);
  result.penalties = extractPenalties(text);

  const { start, end } = extractStartEnd(text);
  result.start_date = start;
  result.end_date = end;

  const startDateValid = start && end && parseDate(end) && parseDate(start) && parseDate(end) > parseDate(start);
  const duration = startDateValid ? durationBetween(start, end) : null;
  const validityLine = extractValidityLine(text);
  if (start && end) {
    result.validity = duration
      ? `Срок: с ${start} по ${end} — ${duration.text}`
      : `Срок: с ${start} по ${end}`;
  } else if (start && !end) {
    result.validity = `Срок с ${start}`;
  } else if (!start && end) {
    result.validity = `Действует до ${end}`;
  } else if (validityLine) {
    result.validity = validityLine;
  } else {
    result.validity = null;
  }
  return result;
}

/** Длительность между двумя датами вида DD.MM.YYYY. */
function durationBetween(start, end) {
  const s = parseDate(start);
  const e = parseDate(end);
  if (!s || !e || !(e.getTime() > s.getTime())) return null;
  let months = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
  if (e.getDate() < s.getDate()) months -= 1;
  const years = Math.floor(months / 12);
  months -= years * 12;
  const days = Math.round((e.getTime() - s.getTime()) / 86400000);
  const parts = [];
  if (years) parts.push(`${years} г.`);
  if (months) parts.push(`${months} мес.`);
  if (!parts.length) return { days, months: 0, years: 0, text: `${days} дн.` };
  return { days, months, years, text: `${parts.join(' ')} (${days} дн.)` };
}

function parseDate(s) {
  if (!s) return null;
  const parts = String(s).split(/[.\-\/]/);
  if (parts.length !== 3) return null;
  const d = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const y = parseInt(parts[2], 10);
  if (isNaN(d) || isNaN(m) || isNaN(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return new Date(y < 100 ? y + 2000 : y, m - 1, d);
}

/** Дополнительное соглашение: дата продления срока действия (или новая дата). */
function extractExtension(text) {
  const lines = String(text).split(/\r?\n/);
  let target = null;
  for (const ln of lines) {
    if (/(срок|продл|отсроч|отло|увеличи|продолже|изменен|доп|изменен|документ|постав|продл)/i.test(ln)) {
      const dates = [...ln.matchAll(/(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/g)].map(m => m[1]);
      if (dates.length) target = dates[dates.length - 1];
    }
  }
  if (!target) {
    const dates = extractDates(text);
    if (dates.length) target = dates[dates.length - 1].value;
  }
  if (target) {
    const parts = target.split(/[.\-\/]/);
    return isValidDateParts(parts[0], parts[1], parts[2]);
  }
  return null;
}

/** Новый предмет по допсоглашению, если указан. */
function extractExtensionSubject(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/предмет/i.test(ln) && ln.length >= 15) {
      return trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 240);
    }
  }
  return null;
}

/** Новый штраф/ответственность по допсоглашению, если указана. */
function extractExtensionPenalty(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/(штраф|неустойк|ответственност|пеня)/i.test(ln)) {
      const v = trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 220);
      if (v && /[А-ЯЁA-Za-z]/.test(v)) return v;
    }
  }
  return null;
}

/** Новые условия оплаты по допсоглашению, если указаны. */
function extractExtensionPayment(text) {
  const lines = String(text).split(/\r?\n/);
  for (const ln of lines) {
    if (/(оплат|расчёт|аванс|платёж|измени)/i.test(ln)) {
      const v = trimValue(ln.replace(/^\s*(?:\d+[.)\]]|[-•])\s*/, ''), 220);
      if (v && /[А-ЯЁA-Za-z]/.test(v)) return v;
    }
  }
  return null;
}

/** Очистка имени документа от контрагента-шаблонов для сравнения. */
function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[«»]/g, ' ')
    .replace(/^(?:ооо|оао|зао|пао|ао|ип|чоу|нко)\s+/i, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Совпадение названий контрагентов (точное или частичное). */
function namesMatch(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.includes(na)) return true;
  if (nb.length >= 4 && na.includes(nb)) return true;
  return false;
}

function classifyDocument(name, text) {
  const n = String(name || '').toLowerCase();
  const t = String(text || '').toLowerCase();
  const nameAddendum = /\bдс\b|\bдсо\b|дополнительн/i.test(n) || /дс[\s№#.\-\d]/.test(n);
  const bodyAddendum = /дополнительное\s*соглашение|дополнительное\s*договорен/i.test(t);
  if (nameAddendum || bodyAddendum) return 'допсоглашение';
  const nameContract = /договор|контракт|соглашение/i.test(n);
  const bodyContract = /договор|контракт/i.test(t);
  if (nameContract || bodyContract) return 'договор';
  return 'документ';
}

function extensionPointValue(docText, pointId) {
  switch (pointId) {
    case 'validity':
    case 'end_date':
      return extractExtension(docText);
    case 'start_date':
      return null;
    case 'subject':
      return extractExtensionSubject(docText);
    case 'amount':
      return extractAmount(docText, { last: true });
    case 'payment':
      return extractExtensionPayment(docText);
    case 'penalties':
      return extractExtensionPenalty(docText);
    default:
      return null;
  }
}

module.exports = {
  POINTS,
  TEXT_EXTS,
  PDF_EXT,
  DOCX_EXT,
  XLSX_EXT,
  extractAll,
  extractDates,
  extractDate,
  extractNumber,
  extractCounterparty,
  extractRoles,
  findAllCompanies,
  extractSubject,
  extractAmount,
  extractPayment,
  extractPenalties,
  extractExtension,
  extractStartEnd,
  extractValidityLine,
  parseValidityLine,
  parseDuration,
  addDuration,
  durationBetween,
  normalizeName,
  namesMatch,
  classifyDocument,
  extensionPointValue,
  collapse,
  trimValue
};
