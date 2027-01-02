export function payWithGiftCard(card, orderCents, now) {
  if (new Date(card.expiresAt) <= now) throw new Error('expired');
  return {
    card: { ...card, balanceCents: card.balanceCents - orderCents },
    stillToPayCents: 0,
  };
}
