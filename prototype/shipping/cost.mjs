const FREE_SHIPPING_THRESHOLD = 50;
const STANDARD_COST = 5.99;
const EXPRESS_COST = 14.99;

export function shippingCost(orderTotal, { express = false } = {}) {
  if (express) return EXPRESS_COST;
  return orderTotal >= FREE_SHIPPING_THRESHOLD ? 0 : STANDARD_COST;
}
