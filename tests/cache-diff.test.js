'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const cache = require('../src/engine/cache');

test('diffFields: changed fields are reported with titles', () => {
  const oldF = { supplier: 'Альфа', buyer: 'Бета', amount: '100 000 рублей', end_date: '01.03.2026', number: '10/2026' };
  const newF = { supplier: 'Альфа', buyer: 'Гамма', amount: '250 000 рублей', end_date: '01.03.2026', number: '10/2026' };
  const changes = cache.diffFields(oldF, newF);
  const byField = Object.fromEntries(changes.map(c => [c.field, c]));
  assert.deepStrictEqual(changes.map(c => c.field).sort(), ['amount', 'buyer']);
  assert.equal(byField.amount.title, 'Сумма');
  assert.equal(byField.amount.from, '100 000 рублей');
  assert.equal(byField.amount.to, '250 000 рублей');
  assert.equal(byField.buyer.to, 'Гамма');
});

test('diffFields: no changes → empty list', () => {
  const f = { supplier: 'Альфа', buyer: 'Бета', amount: null, end_date: null };
  assert.deepStrictEqual(cache.diffFields(f, { ...f }), []);
});

test('diffFields: field removed counts as change', () => {
  const oldF = { supplier: 'Альфа', buyer: 'Бета' };
  const newF = { supplier: 'Альфа' };
  const changes = cache.diffFields(oldF, newF);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].field, 'buyer');
  assert.equal(changes[0].to, null);
});

test('diffFields: empty old fields → no changes (first extraction)', () => {
  const changes = cache.diffFields(null, { supplier: 'Альфа' });
  assert.deepStrictEqual(changes, [{ field: 'supplier', title: 'Поставщик', from: null, to: 'Альфа' }]);
});

test('diffFields: counterparty alias is skipped', () => {
  const changes = cache.diffFields({ counterparty: 'Альфа', supplier: 'Альфа' }, { counterparty: 'Гамма', supplier: 'Альфа' });
  assert.deepStrictEqual(changes, []);
});
