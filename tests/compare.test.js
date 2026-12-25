'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const compare = require('../src/engine/compare');

const V1 = `
ДОГОВОР ПОСТАВКИ № 12/2026-П
от 15.02.2026
ООО «Альфа» и ООО «Бета»
2. Срок действия договора. Договор действует с 01.03.2026 по 01.03.2027.
3. Сумма договора составляет 2 350 000 рублей.
`;

const V2 = `
ДОГОВОР ПОСТАВКИ № 12/2026-П
от 15.02.2026
ООО «Альфа» и ООО «Бета»
2. Срок действия договора. Договор действует с 01.03.2026 по 01.03.2028.
3. Сумма договора составляет 2 500 000 рублей.
`;

test('compareDocuments: одинаковые документы — ноль битв', () => {
  const r = compare.compareDocuments({ text: V1, name: 'a.txt' }, { text: V1, name: 'b.txt' });
  assert.strictEqual(r.changedFields, 0);
  assert.strictEqual(r.diff.counts.add, 0);
  assert.strictEqual(r.diff.counts.del, 0);
});

test('compareDocuments: различия — поля и строки', () => {
  const r = compare.compareDocuments({ text: V1, name: 'v1.txt' }, { text: V2, name: 'v2.txt' });
  assert.ok(r.changedFields >= 1);
  assert.ok(r.diff.counts.add >= 1);
  assert.ok(r.diff.counts.del >= 1);
  const validity = r.fields.find(f => f.id === 'end_date');
  assert.ok(validity.changed);
  assert.notStrictEqual(validity.a, validity.b);
});
