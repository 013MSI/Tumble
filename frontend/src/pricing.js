/**
 * Price preview for managers. Checkout and reporting remain authoritative on the backend.
 * We calculate in cents to match Decimal + ROUND_HALF_UP for 20% on a nonnegative price.
 */
export function splitMachinePrice(price) {
  if (typeof price !== 'string' || !/^\d{1,4}(?:\.\d{1,2})?$/.test(price)) return null
  const dollars = Number(price)
  if (!Number.isFinite(dollars) || dollars > 9999.99) return null
  const priceCents = Math.round(dollars * 100)
  const tumbleCents = Math.round(priceCents * 0.20)
  return { priceCents, tumbleCents, buildingCents: priceCents - tumbleCents }
}

export function formatCents(cents) {
  return (cents / 100).toFixed(2)
}
