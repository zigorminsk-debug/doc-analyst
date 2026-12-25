'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const analyzer = require('../src/engine/analyzer');

const CONTRACT_TEXT = `
ДОГОВОР ПОСТАВКИ № 12/2026-П
от 15.02.2026

ООО «Альфа», именуемое в дальнейшем «Поставщик», с одной стороны, и
ООО «Бета», именуемое в дальнейшем «Покупатель», с другой стороны,
заключили настоящий договор о нижеследующем.

1. Предмет договора. Поставщик обязуется поставить товар Покупателю.
2. Срок действия договора. Договор действует с 01.03.2026 по 01.03.2027.
3. Сумма договора составляет 2 350 000 рублей.
4. Оплата производится в течение 10 рабочих дней с момента поставки товара.
`;

const ADDENDUM_TEXT = `
ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № 1
к договору № 12/2026-П от 15.02.2026

ООО «Альфа», с одной стороны, и ООО «Бета», с другой стороны, заключили настоящее дополнительное соглашение о нижеследующем.

1. Срок действия договора продлевается до 01.03.2028.
2. Стоимость договора изменяется с 2 350 000 рублей на 2 500 000 рублей.

Подписи Сторон
`;

const UNRELATED_TEXT = `
АКТ СДАЧИ-ПРИЁМА № 44-2026
от 10.02.2026
ООО «МонтажСервис» и ООО «Финансы»
1. Предмет: монтажные работы.
2. Срок с 01.03.2026 по 01.03.2027.
3. Цена: 1 500 000 рублей.
`;

function mkDoc(name, text, typeOverride) {
  return {
    path: '/docs/' + name,
    name,
    relPath: name,
    ext: '.txt',
    size: text.length,
    mtime: Date.now(),
    text,
    readError: null
  };
}

test('analyzeFolder: главный документ + допсоглашение от того же контрагента', () => {
  const documents = [
    mkDoc('договор-12-2026.txt', CONTRACT_TEXT),
    mkDoc('ДС-1-допсоглашение.txt', ADDENDUM_TEXT)
  ];
  const result = analyzer.analyzeFolder({
    folderPath: '/docs',
    documents,
    primaryPath: '/docs/договор-12-2026.txt',
    selectedPointIds: ['counterparty', 'number', 'date', 'validity', 'end_date', 'amount', 'subject']
  });
  assert.ok(result);
  assert.strictEqual(result.stats.matchedAddenda, 1);
  assert.strictEqual(result.addenda.length, 1);

  const validity = result.analysis.find(p => p.id === 'validity');
  assert.ok(validity.changed, 'срок должен быть отмечен изменённым');
  assert.match(validity.final.text, /01\.03\.2028/);
  assert.strictEqual(validity.main && /01\.03\.2026/.test(validity.main), true);

  const endDate = result.analysis.find(p => p.id === 'end_date');
  assert.strictEqual(endDate.final.text, '01.03.2028');

  const amount = result.analysis.find(p => p.id === 'amount');
  assert.match(amount.final.text, /2 500 000/);
  assert.strictEqual(amount.main, '2 350 000 рублей');
});

test('analyzeFolder: допсоглашение от другого контрагента не сопоставляется', () => {
  const documents = [
    mkDoc('договор-12-2026.txt', CONTRACT_TEXT),
    mkDoc('ДС-1.txt', UNRELATED_TEXT)
  ];
  const result = analyzer.analyzeFolder({
    folderPath: '/docs',
    documents,
    primaryPath: '/docs/договор-12-2026.txt',
    selectedPointIds: ['validity', 'amount']
  });
  assert.strictEqual(result.stats.matchedAddenda, 0);
  const validity = result.analysis.find(p => p.id === 'validity');
  assert.strictEqual(validity.changed, false);
  assert.strictEqual(validity.final.text, validity.main);
});

test('analyzeFolder: только выбранные пункты попадают в реестр', () => {
  const documents = [mkDoc('договор.txt', CONTRACT_TEXT)];
  const result = analyzer.analyzeFolder({
    folderPath: '/docs',
    documents,
    primaryPath: '/docs/договор.txt',
    selectedPointIds: ['validity']
  });
  assert.strictEqual(result.analysis.length, 1);
  assert.strictEqual(result.analysis[0].id, 'validity');
  assert.strictEqual(result.stats.selectedPoints, 1);
});

test('matchAddendum: совпадение по номеру договора', () => {
  // контрагент ищется через полный номер договора
  const contract = mkDoc('d.txt', CONTRACT_TEXT);
  const addendumText = 'ДОПОЛНИТЕЛЬНОЕ СОГЛАШЕНИЕ № 9\nк договору № 12/2026-П от 15.02.2026\nСрок действия договора продлен до 01.01.2029.';
  const addendum = mkDoc('add.txt', addendumText);
  const matches = analyzer.matchAddendum(
    { primary: contract, fields: { number: '12/2026-П', counterparty: 'ООО «Альфа»' }, counterparty: 'ООО «Альфа»', contractNumber: '12/2026-П', contractDate: '15.02.2026' },
    addendum
  );
  assert.ok(matches.matched);
  assert.strictEqual(matches.reason, 'номер договора');
});
