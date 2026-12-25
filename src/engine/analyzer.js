'use strict';

const {
  POINTS,
  extractAll,
  extractRoles,
  extensionPointValue,
  namesMatch,
  classifyDocument,
  normalizeName,
  collapse,
  trimValue,
  extractDate,
  extractNumber,
  durationBetween
} = require('./parser');

/**
 * Анализ папки документов.
 * documents: [{ path, name, relPath, ext, size, mtime, text, readError }]
 * Возвращает {
 *   folderPath, primaryName, generatedAt, stats,
 *   documents: [{ name, relPath, ext, size, mtime, type, counterparty, number, date, isPrimary, matchedAddendum }],
 *   addenda: [{ name, path, reason, relation }],
 *   analysis: [{ id, title, main, changed, found, duration, addenda: [{ docName, docPath, value, reason }], final: { text, note, changed } }]
 * }
 */
function analyzeFolder({ folderPath, documents, primaryPath, selectedPointIds }) {
  const primary = documents.find(d => d.path === primaryPath) || documents[0];
  if (!primary) return null;

  const fields = extractAll(primary.text || '');
  const roles = extractRoles(primary.text || '');
  const supplier = fields.supplier || roles.supplier || fields.counterparty;
  const buyer = fields.buyer || roles.buyer || null;
  const counterparty = supplier; // главный контрагент для сопоставления допсоглашений
  const contractNumber = fields.number;
  const contractDate = fields.date;

  const matched = [];
  for (const d of documents) {
    if (d.path === primary.path) continue;
    const type = classifyDocument(d.name, d.text || '');
    if (type !== 'допсоглашение') continue;
    const match = matchAddendum({ primary, fields, counterparty, contractNumber, contractDate }, d);
    if (match.matched) {
      matched.push({ doc: d, type: 'допсоглашение', reason: match.reason });
    }
  }
  matched.sort((a, b) => String(a.doc.relPath).localeCompare(String(b.doc.relPath), 'ru'));

  const analysis = [];
  for (const pt of POINTS) {
    if (!selectedPointIds || !selectedPointIds.includes(pt.id)) continue;
    const main = fields[pt.id] || null;
    const addendaRows = matched.map(ad => ({
      docName: ad.doc.name,
      docPath: ad.doc.path,
      reason: ad.reason,
      value: extensionPointValue(ad.doc.text || '', pt.id)
    }));
    const vals = addendaRows.filter(r => r.value).map(r => r.value);
    const changed = vals.length > 0;
    const final = buildFinal(pt.id, main, vals, matched);
    const duration = pt.id === 'validity' && fields.start_date && fields.end_date
      ? durationBetween(fields.start_date, fields.end_date)
      : null;
    analysis.push({
      id: pt.id,
      title: pt.title,
      main,
      found: !!main,
      duration,
      addenda: addendaRows,
      changed,
      final
    });
  }

  const documentsMeta = documents.map(d => {
    const docRoles = d.path === primary.path ? roles : extractRoles(d.text || '');
    return {
      path: d.path,
      name: d.name,
      relPath: d.relPath,
      ext: d.ext,
      size: d.size,
      mtime: d.mtime,
      type: classifyDocument(d.name, d.text || ''),
      counterparty: d.path === primary.path ? counterparty : (docRoles.supplier || docRoles.buyer || extractRoles(d.text || '').supplier || null),
      supplier: docRoles.supplier || null,
      buyer: docRoles.buyer || null,
      number: d.path === primary.path ? contractNumber : extractNumber(d.text || ''),
      date: d.path === primary.path ? contractDate : extractDate(d.text || ''),
      isPrimary: d.path === primary.path,
      matchedAddendum: matched.some(ad => ad.doc.path === d.path)
    };
  });

  const contracts = documentsMeta.filter(d => d.type === 'договор').length;
  const addendaTotal = documentsMeta.filter(d => d.type === 'допсоглашение').length;

  return {
    folderPath,
    primaryPath: primary.path,
    primaryName: primary.name,
    generatedAt: new Date().toISOString(),
    stats: {
      total: documentsMeta.length,
      contracts,
      addenda: addendaTotal,
      matchedAddenda: matched.length,
      selectedPoints: analysis.length
    },
    addenda: matched.map(ad => ({ name: ad.doc.name, path: ad.doc.path, reason: ad.reason })),
    documentsMeta,
    analysis
  };
}

function matchAddendum(contractCtx, addendumDoc) {
  const { primary, fields, counterparty, contractNumber } = contractCtx;
  const text = String(addendumDoc.text || '');
  const lower = text.toLowerCase();

  // 1) номер договора — сильнейшее совпадение
  if (contractNumber && lower.includes(String(contractNumber).toLowerCase())) {
    return { matched: true, reason: 'номер договора' };
  }

  // 2) контрагент: в тексте допсоглашения упомянут тот же контрагент
  if (counterparty) {
    const ctrpNorm = normalizeName(counterparty);
    if (ctrpNorm.length >= 4 && lower.includes(ctrpNorm)) {
      return { matched: true, reason: 'контрагент' };
    }
    // контрагент допсоглашения совпадает по названию
    const addRoles = extractRoles(text);
    const addCt = addRoles.supplier || addRoles.buyer || null;
    if (addCt && namesMatch(counterparty, addCt)) {
      return { matched: true, reason: 'контрагент' };
    }
  }

  return { matched: false, reason: null };
}

function buildFinal(pointId, main, vals, matched) {
  if (!vals.length) {
    return { text: main || '—', changed: false, note: '' };
  }
  const lastVal = vals[vals.length - 1];
  const docNames = [...new Set(matched.map(ad => ad.doc.name))];
  const note = 'Изменено по: ' + docNames.join(', ');

  switch (pointId) {
    case 'validity':
      if (/^\d/.test(lastVal)) return { text: `Продлён до ${lastVal}`, changed: true, note };
      return { text: `Продлён: ${lastVal}`, changed: true, note };
    case 'start_date':
      return { text: main || '—', changed: false, note: 'Основной срок сохранён' };
    case 'end_date':
      return { text: lastVal, changed: true, note };
    case 'amount':
      return { text: lastVal, changed: true, note };
    case 'subject':
      return { text: lastVal, changed: true, note };
    case 'payment':
      return { text: lastVal, changed: true, note };
    case 'penalties':
      return { text: lastVal, changed: true, note };
    default:
      return { text: main || '—', changed: false, note: '' };
  }
}

module.exports = { analyzeFolder, matchAddendum, buildFinal };
