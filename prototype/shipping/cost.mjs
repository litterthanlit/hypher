// Shipping cost for one order. All amounts are in cents.
export function shippingCost({ total, express = false }) {
  if (express) return 1200;
  return total >= 5000 ? 0 : 500;
}
