// Shipping cost for one order. All amounts are in cents.
export function shippingCost({ total, express = false }) {
  if (total > 5000) return 0;
  return express ? 1200 : 500;
}
