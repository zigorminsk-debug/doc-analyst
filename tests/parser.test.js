'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const parser = require('../src/engine/parser');

const CONTRACT = `
ДОГОВОР ПОСТАВКИ № 12/2026-П
от 15.02.2026

ООО «Альфа», именуемое в дальнейшем «Поставщик», с одной стороны, и
ООО «Бета», именуемое в дальнейшем «Покупатель», с другой стороны,
именуемые в дальнейшем «Стороны», заключили настоящий договор о нижеследующем.

1. Предмет договора. Поставщик обязуется поставить товар Покупателю, а Покупатель обязуется принять и оплатить товар.
2. Срок действия договора. Договор действует с 01.03.2026 по 01.03.2027.
3. Сумма договора составляет 2 350 000 рублей.
4. Оплата производится в течение 10 рабочих дней с момента поставки товара.
5. В случае нарушения сроков исполнения обязательств Стороны уплачивают штраф в размере 0,1% за каждый день просрочки.
`;

test('extractAll: контрагент', () => {
  const r = parser.extractAll(CONTRACT);
  assert.strictEqual(r.counterparty, 'ООО «Альфа»');
});

test('extractAll: поставщик и покупатель', () => {
  const r = parser.extractAll(CONTRACT);
  assert.strictEqual(r.supplier, 'ООО «Альфа»');
  assert.strictEqual(r.buyer, 'ООО «Бета»');
});

test('extractRoles: первая фирма = поставщик, вторая = покупатель (без явных ролей)', () => {
  const TEXT = `ДОГОВОР № 5-2026
от 01.02.2026
ООО «Ромашка» и ООО «Заря»
1. Предмет. Поставка товара.`;
  const r = parser.extractRoles(TEXT);
  assert.strictEqual(r.supplier, 'ООО «Ромашка»');
  assert.strictEqual(r.buyer, 'ООО «Заря»');
});

test('extractRoles: одна фирма в обоих ролях — покупатель не дублируется', () => {
  const TEXT = `ДОГОВОР № 6-2026
ООО «Альфа» именуется в дальнейшем «Поставщик», с одной стороны, и ООО «Альфа» именуемое в дальнейшем «Покупатель», с другой стороны.`;
  const roles = parser.extractRoles(TEXT);
  assert.strictEqual(roles.supplier, 'ООО «Альфа»');
  assert.strictEqual(roles.buyer, null);
});

test('extractAll: срок — даты в нижнем регистре без месяцев в строках с сроком', () => {
  const TXT = `ДОГОВОР № 9
от 10.01.2026
Срок действия — 2 года
1. Предмет: поставка товара.`;
  const r = parser.extractAll(TXT);
  assert.strictEqual(r.start_date, null);
  assert.strictEqual(r.end_date, null);
  assert.match(r.validity, /2 года/);
});

test('extractAll: срок с датой и длительностью дополняется вычислением конечной даты', () => {
  const TXT = `ДОГОВОР № 9
от 10.01.2026
Срок действия — 2 года, с 10.01.2026 по 10.01.2028.`;
  const r = parser.extractAll(TXT);
  assert.strictEqual(r.start_date, '10.01.2026');
  assert.strictEqual(r.end_date, '10.01.2028');
});

test('extractAll: срок «продлен до» — конечная дата', () => {
  const TXT = `ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № 1
Срок действия договора продлевается до 01.03.2028.`;
  const r = parser.extractAll(TXT);
  assert.strictEqual(r.end_date, '01.03.2028');
});

test('extractAll: номер и дата договора', () => {
  const r = parser.extractAll(CONTRACT);
  assert.strictEqual(r.number, '12/2026-П');
  assert.strictEqual(r.date, '15.02.2026');
});

test('extractAll: предмет', () => {
  const r = parser.extractAll(CONTRACT);
  assert.match(r.subject, /Предмет договора/);
  assert.match(r.subject, /Поставщик обязуется поставить/);
});

test('extractAll: сумма, сроки, оплата, штрафы', () => {
  const r = parser.extractAll(CONTRACT);
  assert.match(r.amount, /2 350 000/);
  assert.strictEqual(r.start_date, '01.03.2026');
  assert.strictEqual(r.end_date, '01.03.2027');
  assert.match(r.validity, /Срок: с 01\.03\.2026 по 01\.03\.2027/);
  assert.match(r.payment, /Оплата производится/);
  assert.match(r.penalties, /штраф/i);
});

test('durationBetween: точные дни', () => {
  const d = parser.durationBetween('01.03.2026', '01.03.2027');
  assert.strictEqual(d.days, 365);
  assert.match(d.text, /1 г\./);
});

test('extractAll: нет дат — null', () => {
  const r = parser.extractAll('просто обычный текст без дат');
  assert.strictEqual(r.date, null);
  assert.strictEqual(r.start_date, null);
});

test('classifyDocument: договор / допсоглашение / документ', () => {
  assert.strictEqual(parser.classifyDocument('договор.pdf', CONTRACT), 'договор');
  assert.strictEqual(parser.classifyDocument('ДС-1.pdf', CONTRACT), 'допсоглашение');
  assert.strictEqual(parser.classifyDocument('random note.txt', 'просто заметка без ключевых слов'), 'документ');
});

test('extensionPointValue: продление срока по допсоглашению', () => {
  const EXT = `
ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № 1
к договору № 12/2026-П от 15.02.2026

ООО «Альфа», с одной стороны, и ООО «Бета», с другой стороны,
заключили настоящее дополнительное соглашение о нижеследующем.

1. Срок действия договора продлевается до 01.03.2028.
2. Стоимость договора изменяется с 2 350 000 рублей на 2 500 000 рублей.
`;
  assert.strictEqual(parser.extensionPointValue(EXT, 'validity'), '01.03.2028');
  assert.strictEqual(parser.extensionPointValue(EXT, 'end_date'), '01.03.2028');
  assert.match(parser.extensionPointValue(EXT, 'amount'), /2 500 000/);
  assert.strictEqual(parser.extensionPointValue(EXT, 'start_date'), null);
});

test('namesMatch: контрагент можно найти по части имени', () => {
  assert.ok(parser.namesMatch('ООО «Альфа»', 'ООО «Альфа»'));
  assert.ok(parser.namesMatch('ООО «Альфа»', 'Альфа'));
  assert.ok(!parser.namesMatch('ООО «Альфа»', 'ООО «Бета»'));
});
