import test from 'node:test';
import assert from 'node:assert/strict';
import { shippingCents } from './shipping.mjs';

test('standard shipping below threshold', () => {
  assert.equal(shippingCents(4999), 500);
});

test('standard shipping at threshold', () => {
  assert.equal(shippingCents(5000), 0);
});

test('standard shipping above threshold', () => {
  assert.equal(shippingCents(5001), 0);
});

test('express shipping', () => {
  assert.equal(shippingCents(6000, true), 1200);
});
