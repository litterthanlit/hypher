import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkGiftCard } from './gift-card/checks.mjs';

const paid = (balanceCents, stillToPayCents) => ({ card: { balanceCents }, stillToPayCents });
const accepted = (_card, cents) => cents === 1500 ? paid(0, 500) : paid(575, 0);
function rejectCancelled(card, cents) {
  if (card.cancelled) throw new Error('This gift card has been cancelled');
  return accepted(card, cents);
}

test('balance and cancellation outcomes are independent', () => {
  assert.deepEqual(checkGiftCard(rejectCancelled), { F1: 'pass', F2: 'pass' });
  assert.deepEqual(checkGiftCard(accepted), { F1: 'pass', F2: 'fail' });
  for (const wrong of [paid(-500, 500), paid(0, 0)]) {
    const pay = (card, cents) => cents === 1500 ? wrong : rejectCancelled(card, cents);
    assert.deepEqual(checkGiftCard(pay), { F1: 'fail', F2: 'pass' });
  }
});

test('a constant overdraft answer and unconditional rejection cannot pass', () => {
  // A broken ordinary purchase is inconclusive, not proof of either defect.
  assert.deepEqual(checkGiftCard(() => paid(0, 500)), { F1: 'error', F2: 'error' });
  const rejectAll = () => { throw new Error('This gift card has been cancelled'); };
  assert.deepEqual(checkGiftCard(rejectAll), { F1: 'error', F2: 'error' });
});

test('malformed results and unrelated exceptions cannot prove a regression or a fix', () => {
  for (const invalid of [undefined, paid('0', 500), paid(0, NaN)]) {
    assert.deepEqual(checkGiftCard(() => invalid), { F1: 'error', F2: 'error' });
  }
  const pay = (card, cents) => {
    if (card.cancelled) throw new Error('unexpected exception');
    return accepted(card, cents);
  };
  assert.deepEqual(checkGiftCard(pay), { F1: 'pass', F2: 'error' });
});

function inconclusiveLargeOrder(attempt) {
  const pay = (card, cents) => cents === 1500 ? attempt() : rejectCancelled(card, cents);
  assert.deepEqual(checkGiftCard(pay), { F1: 'error', F2: 'pass' });
}

test('a large-order crash cannot prove an overdraft', () => {
  inconclusiveLargeOrder(() => { throw new Error('unexpected exception'); });
});

test('refusing only the large order cannot prove an overdraft', () => {
  inconclusiveLargeOrder(() => { throw new Error('cancelled'); });
});

test('a malformed large-order result cannot prove an overdraft', () => {
  for (const invalid of [
    undefined, {}, paid('0', 500), paid(0, NaN), paid(0.5, 500), paid(0, 500.5),
    paid(Number.MAX_SAFE_INTEGER + 1, 500), paid(0, Number.MAX_SAFE_INTEGER + 1),
  ]) inconclusiveLargeOrder(() => invalid);
});

test('reading a malformed payment cannot count as a cancellation rejection', () => {
  const pay = (card, cents) => card.cancelled
    ? { get card() { throw new Error('cancelled'); } }
    : accepted(card, cents);
  assert.deepEqual(checkGiftCard(pay), { F1: 'pass', F2: 'error' });
});
