import assert from 'node:assert/strict';
import test from 'node:test';

import { validateVerificationReadings } from '../src/utils/taskValidation.js';

test('validateVerificationReadings rejects negative or inverted readings', () => {
  const inverted = validateVerificationReadings('100', '200');
  assert.equal(inverted.ok, false);
  assert.match(inverted.error, /before reading >= after reading/i);

  const negativeBefore = validateVerificationReadings('-5', '10');
  assert.equal(negativeBefore.ok, false);

  const negativeAfter = validateVerificationReadings('50', '-1');
  assert.equal(negativeAfter.ok, false);

  const missing = validateVerificationReadings('', '10');
  assert.equal(missing.ok, false);
});

test('validateVerificationReadings accepts valid non-negative meter readings', () => {
  const valid = validateVerificationReadings('500', '350');
  assert.equal(valid.ok, true);
  assert.equal(valid.error, '');
  assert.equal(valid.beforeVal, 500);
  assert.equal(valid.afterVal, 350);

  const zeroEqual = validateVerificationReadings('0', '0');
  assert.equal(zeroEqual.ok, true);
});
