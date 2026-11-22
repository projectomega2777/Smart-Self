/**
 * Spoken quantity parser tests.
 *
 * Run with:
 *   node --experimental-strip-types --test tests/voice/spoken-quantity.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpokenQuantity,
  detectUnit,
} from '../../src/lib/voice/spoken-quantity.ts';

test('parses English quantities', () => {
  assert.equal(parseSpokenQuantity('twenty five')?.quantity, 25);
  assert.equal(parseSpokenQuantity('25 packets')?.quantity, 25);
  assert.equal(parseSpokenQuantity('25 packets')?.unit, 'pack');
  assert.equal(parseSpokenQuantity('two hundred fifty')?.quantity, 250);
  assert.equal(parseSpokenQuantity('one point five kilo')?.quantity, 1.5);
  assert.equal(parseSpokenQuantity('one point five kilo')?.unit, 'kg');
});

test('parses Hinglish quantities', () => {
  assert.equal(parseSpokenQuantity('pachchees')?.quantity, 25);
  assert.equal(parseSpokenQuantity('do sau pachas')?.quantity, 250);
  assert.equal(parseSpokenQuantity('dedh kilo')?.quantity, 1.5);
  assert.equal(parseSpokenQuantity('pandrah packet')?.quantity, 15);
  assert.equal(parseSpokenQuantity('ek sau bees')?.quantity, 120);
});

test('parses Hindi number words 0-20', () => {
  const cases = {
    'एक': 1,
    'दस': 10,
    'पंद्रह': 15,
    'उन्नीस': 19,
    'बीस': 20,
  };
  for (const [word, expected] of Object.entries(cases)) {
    assert.equal(parseSpokenQuantity(word)?.quantity, expected, word);
  }
});

test('parses compound Hindi numbers 21-99', () => {
  const cases = {
    'इक्कीस': 21,
    'बत्तीस': 32,
    'उनतीस': 29,
    'उनतालीस': 39,
    'उनचास': 49,
    'पचास': 50,
    'इक्यावन': 51,
    'सत्तावन': 57,
    'उनहत्तर': 69,
    'सतहत्तर': 77,
    'अठहत्तर': 78,
    'नवासी': 89,
    'निन्यानवे': 99,
  };
  for (const [word, expected] of Object.entries(cases)) {
    assert.equal(parseSpokenQuantity(word)?.quantity, expected, word);
  }
});

test('parses Hindi hundreds and hundred combinations', () => {
  assert.equal(parseSpokenQuantity('एक सौ')?.quantity, 100);
  assert.equal(parseSpokenQuantity('सौ')?.quantity, 100);
  assert.equal(parseSpokenQuantity('दो सौ')?.quantity, 200);
  assert.equal(parseSpokenQuantity('तीन सौ')?.quantity, 300);
  assert.equal(parseSpokenQuantity('एक सौ पच्चीस')?.quantity, 125);
  assert.equal(parseSpokenQuantity('एक सौ उनतालीस')?.quantity, 139);
  assert.equal(parseSpokenQuantity('दो सौ पचास')?.quantity, 250);
  assert.equal(parseSpokenQuantity('नौ सौ निन्यानवे')?.quantity, 999);
  assert.equal(parseSpokenQuantity('दो हज़ार पाँच सौ')?.quantity, 2500);
});

test('parses Hindi fractions', () => {
  assert.equal(parseSpokenQuantity('डेढ़')?.quantity, 1.5);
  assert.equal(parseSpokenQuantity('ढाई')?.quantity, 2.5);
  assert.equal(parseSpokenQuantity('डेढ़ किलो')?.quantity, 1.5);
  assert.equal(parseSpokenQuantity('ढाई किलो')?.quantity, 2.5);
  assert.equal(parseSpokenQuantity('आधा किलो')?.quantity, 0.5);
});

test('parses Hindi numbers with units', () => {
  assert.equal(parseSpokenQuantity('एक सौ ग्राम')?.quantity, 100);
  assert.equal(parseSpokenQuantity('एक सौ ग्राम')?.unit, 'g');
  assert.equal(parseSpokenQuantity('सौ किलो')?.quantity, 100);
  assert.equal(parseSpokenQuantity('सौ किलो')?.unit, 'kg');
  assert.equal(parseSpokenQuantity('उनतालीस पैकेट')?.quantity, 39);
  assert.equal(parseSpokenQuantity('उनतालीस पैकेट')?.unit, 'pack');
  assert.equal(parseSpokenQuantity('एक सौ पच्चीस पीस')?.quantity, 125);
  assert.equal(parseSpokenQuantity('एक सौ पच्चीस पीस')?.unit, 'pcs');
});

test('supports Devanagari digits and punctuation', () => {
  assert.equal(parseSpokenQuantity('२५ पैकेट')?.quantity, 25);
  assert.equal(parseSpokenQuantity('२५ पैकेट')?.unit, 'pack');
  assert.equal(parseSpokenQuantity('१०० ग्राम')?.quantity, 100);
  assert.equal(parseSpokenQuantity('२५, पैकेट')?.quantity, 25);
  assert.equal(parseSpokenQuantity('उनतालीस।')?.quantity, 39);
});

test('handles speech-recognition spacing variations', () => {
  assert.equal(parseSpokenQuantity('उन तालीस')?.quantity, 39);
  assert.equal(parseSpokenQuantity('एकसौ')?.quantity, 100);
  assert.equal(parseSpokenQuantity('दोसौपचास')?.quantity, 250);
  assert.equal(parseSpokenQuantity('डे ढ़ किलो')?.quantity, 1.5);
  assert.equal(parseSpokenQuantity('पच्चीस कि लो')?.quantity, 25);
  assert.equal(parseSpokenQuantity('पच्चीस कि लो')?.unit, 'kg');
});

test('refuses to invent a quantity from unrelated speech', () => {
  assert.equal(parseSpokenQuantity('product add karo'), null);
  assert.equal(parseSpokenQuantity('amul butter'), null);
  assert.equal(parseSpokenQuantity(''), null);
  assert.equal(parseSpokenQuantity('   '), null);
});

test('rejects ambiguous Hindi phrases', () => {
  assert.equal(parseSpokenQuantity('दो या तीन'), null);
  assert.equal(parseSpokenQuantity('दो से तीन किलो'), null);
  assert.equal(parseSpokenQuantity('दो और तीन'), null);
  assert.equal(parseSpokenQuantity('दो किलो तीन पैकेट'), null);
  // A hundred makes the additive phrase unambiguous.
  assert.equal(parseSpokenQuantity('दो सौ और पचास')?.quantity, 250);
});

test('rejects unsupported quantity modifiers instead of dropping them', () => {
  assert.equal(parseSpokenQuantity('सवा दो किलो'), null);
  assert.equal(parseSpokenQuantity('पौने तीन किलो'), null);
  assert.equal(parseSpokenQuantity('दो दर्जन'), null);
  assert.equal(parseSpokenQuantity('एक लाख'), null);
  assert.equal(parseSpokenQuantity('two dozen'), null);
});

test('detects units independently', () => {
  assert.equal(detectUnit('packet'), 'pack');
  assert.equal(detectUnit('किलो'), 'kg');
  assert.equal(detectUnit('litre'), 'L');
  assert.equal(detectUnit('pouch'), 'pouch');
  assert.equal(detectUnit('no unit here'), undefined);
});
