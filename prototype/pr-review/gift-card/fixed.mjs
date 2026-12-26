// Synthetic B: refuse cancelled cards and apply only the available balance.
export function payWithGiftCard({ balanceCents, cancelled }, order) {
  if (cancelled) throw new Error('cancelled');
  return {
    card: { balanceCents: Math.max(0, balanceCents - order) },
    stillToPayCents: Math.max(0, order - balanceCents),
  };
}
