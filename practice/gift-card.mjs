// Practice exercise. The product does not use this file.
export function payWithGiftCard(card, orderCents, now = new Date()) {
  if (now > new Date(card.expiresAt)) {
    throw new Error('This gift card has expired');
  }
  return {
    card: { ...card, balanceCents: card.balanceCents - orderCents },
    stillToPayCents: 0,
  };
}
