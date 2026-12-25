'use strict';

const { diffLines } = require('diff');
const { POINTS, extractAll, namesMatch, collapse } = require('./parser');

/**
 * Сравнение двух документов: полевые расхождения и поканточный diff строк.
 * docs: { text, name }
 */
function compareDocuments(docA, docB) {
  const textA = String(docA.text || '');
  const textB = String(docB.text || '');

  const fieldsA = extractAll(textA);
  const fieldsB = extractAll(textB);

  const fields = POINTS.map(pt => {
    const a = fieldsA[pt.id] || null;
    const b = fieldsB[pt.id] || null;
    return {
      id: pt.id,
      title: pt.title,
      a,
      b,
      match: (a || '') === (b || ''),
      changed: (a || '') !== (b || '')
    };
  });

  const changes = diffLines(textA, textB);
  const ops = [];
  let counts = { add: 0, del: 0, eq: 0 };
  for (const ch of changes) {
    const lines = ch.value.split(/\r?\n/).filter(l => l !== '');
    const n = lines.length;
    if (ch.added) {
      counts.add += n;
      ops.push({ type: 'add', lines });
    } else if (ch.removed) {
      counts.del += n;
      ops.push({ type: 'del', lines });
    } else {
      counts.eq += n;
      ops.push({ type: 'eq', lines });
    }
  }

  return {
    aName: docA.name || 'Документ A',
    bName: docB.name || 'Документ B',
    fields,
    diff: { ops, counts },
    changedFields: fields.filter(f => f.changed).length,
    totalFields: fields.length
  };
}

module.exports = { compareDocuments };
