/**
 * tests/format.test.js
 * --------------------
 * Unit tests for the browser helper public/js/format.js, mainly for reading
 * amounts typed into forms. The file is a plain browser script, so it is run
 * here in a small sandbox with a fake window and document.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const sandbox = { window: {}, document: { addEventListener() {} }, Intl };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/format.js'), 'utf8'), sandbox);
const { format } = sandbox.window;

test('reads amounts in English and German notation', () => {
  const cases = {
    '1234.56': 123456,
    '1234,56': 123456,
    '1.234,56': 123456,
    '1,234.56': 123456,
    '1 234,56': 123456,
    '€ 12': 1200,
    '12.5': 1250,
    '12,50': 1250,
    ',5': 50,
    '12,': 1200,
    '0': 0,
    '250,000.00': 25000000,
  };
  for (const [input, cents] of Object.entries(cases)) {
    assert.equal(format.parseEuroToCents(input), cents, input);
  }
});

test('a separator followed by three digits separates thousands', () => {
  assert.equal(format.parseEuroToCents('250.000'), 25000000);
  assert.equal(format.parseEuroToCents('1.500'), 150000);
  assert.equal(format.parseEuroToCents('1,500'), 150000);
  assert.equal(format.parseEuroToCents('1.000.000'), 100000000);
  assert.equal(format.parseEuroToCents('1,000,000.50'), 100000050);
});

test('negative amounts (e.g. an overdrawn opening balance)', () => {
  assert.equal(format.parseEuroToCents('-50'), -5000);
  assert.equal(format.parseEuroToCents('−12,5'), -1250);
  assert.equal(format.parseEuroToCents('-0'), 0);
});

test('invalid input gives NaN instead of a wrong amount', () => {
  for (const input of ['', 'abc', '.', '12e3', '0,500', '1.2345', '12.345,678', '1.23.4', '2.500.00']) {
    assert.ok(Number.isNaN(format.parseEuroToCents(input)), JSON.stringify(input));
  }
});

test('euroInput writes amounts back in a form the parser reads again', () => {
  assert.equal(format.euroInput(25000000), '250,000.00');
  assert.equal(format.euroInput(-150), '-1.50');
  for (const cents of [0, 5, 150000, 25000000, -123456]) {
    assert.equal(format.parseEuroToCents(format.euroInput(cents)), cents);
  }
});
