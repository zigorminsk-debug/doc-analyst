'use strict';

/**
 * Чисто текстовое извлечение пунктов из документов.
 * Не зависит от Electron: используется и в тестах (node --test), и в main-процессе.
 */

const POINTS = [
  { id: 'counterparty', title: 'Наименование контрагента' },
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

const TEXT_EXTS = new Set(['.txt', '.text', '.md', '.markdown', '.csv', '.json', '.html', '.htm', '.log', '.xml']);
const PDF_EXT = '.pdf';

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

/** Контрагент: фирма «ООО «Ромашка»», «АО ...» и т.п. */
function extractCounterparty(text) {
  const ent = String(text).match(/(?:ООО|ОАО|ЗАО|ПАО|АО|ИП|ЧОУ|НКО)\s*(?:«[^»]{2,120}»|"[^"]{2,120}"|[А-ЯЁ][\w\s\-,.]{2,90})/i);
  if (ent) {
    let v = collapse(ent[0]);
    // убрать хвостовые хвосты типа «ООО» с запятой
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

/** Строка со сроком действия. */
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

/** Начало/конец действия: даты в строках со словами «срок», «действ». */
function extractStartEnd(text) {
  const lines = String(text).split(/\r?\n/);
  // 1) строка со словом «срок»/«действ» и датой — приоритет
  for (const ln of lines) {
    if (/(срок|действ)/i.test(ln) && /\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4}/.test(ln)) {
      const dates = [];
      for (const m of ln.matchAll(/(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/g)) {
        const parts = m[1].split(/[.\-\/]/);
        const v = isValidDateParts(parts[0], parts[1], parts[2]);
        if (v) dates.push(v);
      }
      if (dates.length) return { start: dates[0], end: dates[dates.length - 1] };
    }
  }
  // 2) любая строка со словами «срок»/«действ» + фолбэк на все даты
  for (const ln of lines) {
    if (/(срок|действ|начал|период)/i.test(ln) && /\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4}/.test(ln)) {
      const dates = [];
      for (const m of ln.matchAll(/(\d{1,2}[.\-\/]\d{1,2}[.\-\/]\d{2,4})/g)) {
        const parts = m[1].split(/[.\-\/]/);
        const v = isValidDateParts(parts[0], parts[1], parts[2]);
        if (v) dates.push(v);
      }
      if (dates.length) return { start: dates[0], end: dates[dates.length - 1] };
    }
  }
  const all = extractDates(text);
  if (!all.length) return { start: null, end: null };
  return { start: all[0].value, end: all[all.length - 1].value };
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
  result.counterparty = extractCounterparty(text);
  result.number = extractNumber(text);
  result.date = extractDate(text);
  result.subject = extractSubject(text);
  result.amount = extractAmount(text);
  result.payment = extractPayment(text);
  result.penalties = extractPenalties(text);

  const { start, end } = extractStartEnd(text);
  result.start_date = start;
  result.end_date = end;

  const validityLine = extractValidityLine(text);
  if (validityLine) {
    result.validity = validityLine;
  } else if (start && end) {
    const d = durationBetween(start, end);
    result.validity = `Срок: с ${start} по ${end}${d ? ' (' + d.text + ')' : ''}`;
  }
  if (start && end) {
    const d = durationBetween(start, end);
    if (d) result.validity = result.validity ? `${result.validity} — ${d.text}` : `Срок: с ${start} по ${end} (${d.text})`;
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
  extractAll,
  extractDates,
  extractDate,
  extractNumber,
  extractCounterparty,
  extractSubject,
  extractAmount,
  extractPayment,
  extractPenalties,
  extractExtension,
  extractStartEnd,
  extractValidityLine,
  durationBetween,
  normalizeName,
  namesMatch,
  classifyDocument,
  extensionPointValue,
  collapse,
  trimValue
};
