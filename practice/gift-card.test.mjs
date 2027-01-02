import test from 'node:test';
import assert from 'node:assert/strict';
import { payWithGiftCard } from './gift-card.mjs';

const now = new Date('2026-12-24T12:00:00Z');
const card = {
  balanceCents: 5000,
  expiresAt: '2027-06-30T23:59:59Z',
  cancelled: false,
};

test('pays an order the card can cover', () => {
  const result = payWithGiftCard(card, 3000, now);
  assert.equal(result.card.balanceCents, 2000);
  assert.equal(result.stillToPayCents, 0);
});

test('refuses an expired card', () => {
  const expired = { ...card, expiresAt: '2026-01-31T23:59:59Z' };
  assert.throws(() => payWithGiftCard(expired, 3000, now), /expired/);
});

test('uses what is left and reports the rest', () => {
  const nearlyEmpty = { ...card, balanceCents: 1000 };
  const result = payWithGiftCard(nearlyEmpty, 1500, now);
  assert.equal(result.card.balanceCents, 0);
  assert.equal(result.stillToPayCents, 500);
});

test('refuses a cancelled card', () => {
  const cancelled = { ...card, cancelled: true };
  assert.throws(() => payWithGiftCard(cancelled, 3000, now), /cancelled/);
});
