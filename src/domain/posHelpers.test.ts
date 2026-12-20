import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCartPackQuantity,
  getDiscountPermissionState,
  nextSearchHighlightIndex,
  stepCartPackQuantity,
} from './posHelpers.ts';

test('stepCartPackQuantity clamps between 1 and maximum affordable pack count', () => {
  // 25 tablets available, 10 per strip => max 2 strips
  assert.deepEqual(stepCartPackQuantity(1, 1, 10, 25), {
    packQty: 2,
    baseUnits: 20,
    maxPackQty: 2,
  });
  // Trying to step above max stays at 2
  assert.deepEqual(stepCartPackQuantity(2, 1, 10, 25), {
    packQty: 2,
    baseUnits: 20,
    maxPackQty: 2,
  });
  // Stepping below 1 stays at 1
  assert.deepEqual(stepCartPackQuantity(1, -1, 10, 25), {
    packQty: 1,
    baseUnits: 10,
    maxPackQty: 2,
  });
  // Clamp explicit input
  assert.deepEqual(clampCartPackQuantity(9, 10, 25), {
    packQty: 2,
    baseUnits: 20,
    maxPackQty: 2,
  });
});

test('nextSearchHighlightIndex cycles keyboard arrows cleanly', () => {
  assert.equal(nextSearchHighlightIndex(-1, 'down', 3), 0);
  assert.equal(nextSearchHighlightIndex(0, 'down', 3), 1);
  assert.equal(nextSearchHighlightIndex(2, 'down', 3), 0);
  assert.equal(nextSearchHighlightIndex(0, 'up', 3), 2);
  assert.equal(nextSearchHighlightIndex(1, 'reset', 3), -1);
  assert.equal(nextSearchHighlightIndex(-1, 'down', 0), -1);
});

test('getDiscountPermissionState restricts bill discount editing to owners only', () => {
  assert.deepEqual(getDiscountPermissionState('owner'), {
    allowed: true,
    reasonKey: 'pos.discountHint',
  });
  assert.deepEqual(getDiscountPermissionState('pharmacist'), {
    allowed: false,
    reasonKey: 'pos.discountLocked',
  });
  assert.deepEqual(getDiscountPermissionState('cashier'), {
    allowed: false,
    reasonKey: 'pos.discountLocked',
  });
});
