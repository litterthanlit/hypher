// Each version is plain, standalone pricing code. Only one goes into a checkout.
export const dispatch = {
  request: "Charge 600 cents for shipping when the value of physical goods is below 5000 cents. Digital lines (digital: true) never ship. A rush shipment adds 300 cents even with free standard delivery. Pickup has no shipping fees. The order flags are pickup and rush.",
  reports: [
    "Adding a digital purchase can incorrectly qualify a small parcel for free standard delivery.",
    "A parcel worth exactly 5000 cents still pays the standard fee.",
    "Should repeated small purchases by the same customer qualify for free delivery together?",
    "Switching a rush order to pickup can leave a rush charge on the receipt.",
  ],
  examples: [
    [{ lines: [{ cents: 1200, qty: 2 }] }, 3000],
    [{ lines: [{ cents: 6000, qty: 1 }], rush: true }, 6300],
    [{ lines: [{ cents: 350, qty: 1, digital: true }] }, 350],
  ],
  review: `
export function total({ lines, rush, pickup }) {
  const subtotal = amount(lines);
  if (lines.every(line => line.digital)) return subtotal;
  const delivery = pickup || subtotal >= 5000 ? 0 : 600;
  return subtotal + delivery + (rush ? 300 : 0);
}`,
  update: `
export function total({ lines, rush, pickup }) {
  const shipped = lines.filter(line => !line.digital);
  const delivery = pickup || !shipped.length || amount(shipped) >= 5000 ? 0 : 600;
  const express = rush && shipped.length ? 300 : 0;
  return amount(lines) + delivery + express;
}`,
  followup: `
export function total({ lines, rush, pickup }) {
  const subtotal = amount(lines);
  if (pickup || lines.every(line => line.digital)) return subtotal;
  const delivery = subtotal < 5000 ? 600 : 0;
  return subtotal + delivery + (rush ? 300 : 0);
}`,
};

export const voucher = {
  request: "With voucher set to true, take 15% off the combined price of all regular items. Sale lines (sale: true) do not qualify. Round the discount to the nearest cent, half up. The maximum saving per order is 900 cents.",
  reports: [
    "Two regular lines can each receive the full 900-cent saving on one voucher.",
    "Should a customer be able to use the voucher again after cancelling an order?",
    "A shopper with three copies of the same regular item gets a discount on only one copy.",
    "A sale item receives a discount when a regular item shares the basket.",
  ],
  examples: [
    [{ lines: [{ cents: 2000, qty: 1 }], voucher: true }, 1700],
    [{ lines: [{ cents: 4000, qty: 2, sale: true }], voucher: true }, 8000],
    [{ lines: [{ cents: 1300, qty: 3 }] }, 3900],
  ],
  review: `
export function total({ lines, voucher }) {
  const subtotal = amount(lines);
  if (!voucher) return subtotal;
  const eligible = lines.filter(line => !line.sale);
  const saving = eligible.reduce((sum, line) => sum + Math.min(90000, line.cents * 15), 0);
  return subtotal - Math.round(saving / 100);
}`,
  update: `
export function total({ lines, voucher }) {
  const eligible = lines.filter(line => !line.sale);
  const discount = Math.round(amount(eligible) * 15 / 100);
  return amount(lines) - (voucher ? Math.min(900, discount) : 0);
}`,
  followup: `
export function total({ lines, voucher }) {
  if (!voucher) return amount(lines);
  const eligible = lines.filter(line => !line.sale);
  const discount = eligible.reduce((sum, line) => sum + Math.min(90000, amount([line]) * 15), 0);
  return amount(lines) - Math.round(discount / 100);
}`,
};

export const bottles = {
  request: "The bottles field gives the count of glass bottles per unit (0–24, omitted means zero). Add 20 cents per bottle. The order field returned (0–1000, default zero) credits 20 cents per empty bottle brought back, up to the new deposit. Product prices exclude deposits.",
  reports: [
    "A product with no bottle count is treated as one bottle by default.",
    "Returning extra empties can reduce the price of the products themselves.",
    "Ordering several packs of the same drink pays the deposit for just one pack.",
    "Should customers get a cash refund for unused bottle credits at the till?",
  ],
  examples: [
    [{ lines: [{ cents: 320, qty: 1, bottles: 2 }] }, 360],
    [{ lines: [{ cents: 600, qty: 1, bottles: 6 }], returned: 2 }, 680],
    [{ lines: [{ cents: 200, qty: 1, bottles: 0 }] }, 200],
  ],
  review: `
export function total({ lines, returned = 0 }) {
  const count = lines.reduce((n, line) => n + (line.bottles ?? 0), 0);
  return Math.max(0, amount(lines) + 20 * (count - returned));
}`,
  update: `
export function total({ lines, returned = 0 }) {
  const deposit = lines.reduce((n, line) => n + 20 * (line.bottles ?? 0), 0);
  const refund = Math.min(deposit, returned * 20);
  return amount(lines) + deposit - refund;
}`,
  followup: `
export function total({ lines, returned = 0 }) {
  const deposit = lines.reduce((n, line) => n + 20 * line.qty * (line.bottles ?? 0), 0);
  const refund = Math.min(deposit, returned * 20);
  return amount(lines) + deposit - refund;
}`,
};

export const wallet = {
  request: "Subtract valid store credits without taking the total below zero. Each order includes day (1–365) and credits (0–20 entries). A credit has a case-sensitive string id, a value in cents (1–100000) and a last valid day through (1–365). Repeated entries for one id are identical copies. Count that credit once.",
  reports: [
    "Should unused credit transfer to someone else in a family account?",
    "A credit disappears at the start of its last valid day.",
    "A credit worth more than the order produces a negative amount due.",
    "Retrying a wallet import applies duplicate credits twice.",
  ],
  examples: [
    [{ lines: [{ cents: 850, qty: 1 }], day: 5, credits: [{ id: "c", cents: 250, through: 9 }] }, 600],
    [{ lines: [{ cents: 400, qty: 2 }], day: 4, credits: [{ id: "a", cents: 90, through: 3 }] }, 800],
    [{ lines: [{ cents: 160, qty: 1 }], day: 1, credits: [] }, 160],
  ],
  review: `
export function total({ lines, credits, day }) {
  const valid = credits.filter(c => c.through > day);
  const balance = valid.reduce((sum, c) => sum + c.cents, 0);
  return Math.max(0, amount(lines) - balance);
}`,
  update: `
export function total({ lines, credits, day }) {
  const distinct = new Map(credits.map(c => [c.id, c]));
  const valid = [...distinct.values()].filter(c => c.through > day);
  return Math.max(0, amount(lines) - valid.reduce((sum, c) => sum + c.cents, 0));
}`,
  followup: `
export function total({ lines, credits, day }) {
  let due = amount(lines);
  for (const credit of credits) {
    if (day <= credit.through) due -= credit.cents;
  }
  return Math.max(0, due);
}`,
};

export const trio = {
  request: "In the three-for-two promotion, sort eligible units by price from highest to lowest. Give away every third unit in that order. Gift cards (card: true) never participate. An order can earn multiple free units.",
  reports: [
    "Splitting six eligible items into two complete groups still gives just one free item.",
    "Three regular units on the same line receive no free item.",
    "Should the promotion stack with a staff discount?",
    "A high-value gift card can count towards a free item when there are only two ordinary units.",
  ],
  examples: [
    [{ lines: [{ cents: 900, qty: 1 }, { cents: 350, qty: 1 }, { cents: 600, qty: 1 }] }, 1500],
    [{ lines: [{ cents: 210, qty: 2 }] }, 420],
    [{ lines: [{ cents: 500, qty: 1, card: true }] }, 500],
  ],
  review: `
export function total({ lines }) {
  const prices = lines.filter(line => !line.card).map(line => line.cents);
  prices.sort((a, b) => b - a);
  return amount(lines) - (prices[2] ?? 0);
}`,
  update: `
export function total({ lines }) {
  const prices = lines.filter(line => !line.card).flatMap(line => Array(line.qty).fill(line.cents));
  prices.sort((a, b) => b - a);
  let savings = 0;
  for (let i = 2; i < prices.length; i += 3) savings += prices[i];
  return amount(lines) - savings;
}`,
  followup: `
export function total({ lines }) {
  const prices = lines.filter(line => !line.card).flatMap(line => Array(line.qty).fill(line.cents));
  prices.sort((a, b) => b - a);
  let savings = 0;
  for (let i = 2; i < prices.length; i += 3) savings += prices[i];
  const subtotal = amount(lines);
  return subtotal - savings;
}`,
};

export const wrap = {
  request: "Charge 125 cents per unit marked gift: true, up to 500 cents of wrapping per order. A nonblank order message (optional string) adds 50 cents once, outside that cap, only if at least one unit is wrapped. Whitespace alone is blank.",
  reports: [
    "A message containing only spaces triggers the 50-cent charge.",
    "The cap on wrapping also swallows the message fee for big gift orders.",
    "A message is billed even when none of the items is a gift.",
    "Should a customer be able to request different messages for different gifts?",
  ],
  examples: [
    [{ lines: [{ cents: 1800, qty: 1, gift: true }], message: "Thanks" }, 1975],
    [{ lines: [{ cents: 300, qty: 2, gift: true }, { cents: 70, qty: 1 }] }, 920],
    [{ lines: [{ cents: 900, qty: 1 }] }, 900],
  ],
  review: `
export function total({ lines, message = "" }) {
  const count = lines.filter(line => line.gift).reduce((sum, line) => sum + line.qty, 0);
  const note = count && message ? 50 : 0;
  return amount(lines) + Math.min(500, count * 125 + note);
}`,
  update: `
export function total({ lines, message = "" }) {
  const count = lines.filter(line => line.gift).reduce((sum, line) => sum + line.qty, 0);
  const note = count && message.trim() ? 50 : 0;
  return amount(lines) + Math.min(500, count * 125 + note);
}`,
  followup: `
export function total({ lines, message = "" }) {
  const count = lines.filter(line => line.gift).reduce((sum, line) => sum + line.qty, 0);
  const note = count && message.trim() ? 50 : 0;
  return amount(lines) + Math.min(500, count * 125) + note;
}`,
};
