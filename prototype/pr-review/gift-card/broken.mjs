// Synthetic A: charges the whole order to any card.
export function payWithGiftCard({ balanceCents }, order) {
  return { card: { balanceCents: balanceCents - order }, stillToPayCents: 0 };
}
