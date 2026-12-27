// Disposable practice module. No customer data or payment service.
export function payWithGiftCard(card, orderCents, now) {
  if (now >= new Date(card.expiresAt)) throw new Error('expired');
  if (card.cancelled) throw new Error('cancelled');

  const paidCents = Math.min(card.balanceCents, orderCents);
  return {
    card: { ...card, balanceCents: card.balanceCents - paidCents },
    stillToPayCents: orderCents - paidCents,
  };
}
