export function shippingCents(subtotalCents, express = false) {
  if (express) {
    return 1200;
  }
  return subtotalCents >= 5000 ? 0 : 500;
}
