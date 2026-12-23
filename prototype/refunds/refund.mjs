const REFUND_WINDOW_DAYS = 30;
const OPENED_REFUND_RATE = 0.5;

export function refundAmount(price, { daysSincePurchase, opened = false }) {
  if (daysSincePurchase > REFUND_WINDOW_DAYS) return 0;
  return opened ? price * OPENED_REFUND_RATE : price;
}
