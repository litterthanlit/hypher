// Practice exercise. The product does not use this file.
export function payWithGiftCard(card, orderCents, now = new Date()) {
  if (card.cancelled) {
    throw new Error('This gift card has been cancelled');
  }
  if (now > new Date(card.expiresAt)) {
    throw new Error('This gift card has expired');
  }
  const usedCents = Math.min(card.balanceCents, orderCents);
  return {
    card: { ...card, balanceCents: card.balanceCents - usedCents },
    stillToPayCents: orderCents - usedCents,
  };
}
