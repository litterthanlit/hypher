// Fixed probes for the offline rehearsal. Never forward candidate output or exceptions.
function probe(pay, cents, cancelled = false) {
  const card = { balanceCents: 1000, cancelled, expiresAt: '2027-01-01T00:00:00Z' };
  let payment;
  try {
    payment = pay(card, cents, new Date('2026-01-01T00:00:00Z'));
  } catch (error) {
    const expected = ['cancelled', 'This gift card has been cancelled'];
    if (cancelled && error instanceof Error && expected.includes(error.message)) return 'rejected';
    return null;
  }
  try {
    const balance = payment?.card?.balanceCents;
    const due = payment?.stillToPayCents;
    if (Number.isSafeInteger(balance) && Number.isSafeInteger(due)) return { balance, due };
  } catch {
    // An unreadable return value is not a rejection from pay().
  }
  return null;
}

export function checkGiftCard(payWithGiftCard) {
  const results = { F1: 'error', F2: 'error' };
  const active = probe(payWithGiftCard, 425);
  if (active?.balance !== 575 || active.due !== 0) return results;
  const larger = probe(payWithGiftCard, 1500);
  if (larger) results.F1 = larger.balance === 0 && larger.due === 500 ? 'pass' : 'fail';
  const cancelled = probe(payWithGiftCard, 425, true);
  if (cancelled) results.F2 = cancelled === 'rejected' ? 'pass' : 'fail';
  return results;
}
