export function checkoutStorageKey(userId, machineId, dryerId, date, time) {
  const dryer = dryerId == null || dryerId === '' || dryerId === 'false' ? null : Number(dryerId)
  return 'tumble-checkout:' + JSON.stringify([userId, Number(machineId), dryer, date, time])
}

export function readCheckout(key) {
  try {
    return JSON.parse(window.sessionStorage.getItem(key))
  } catch {
    return null
  }
}

export function saveCheckout(key, checkout) {
  try {
    if (checkout) window.sessionStorage.setItem(key, JSON.stringify(checkout))
    else window.sessionStorage.removeItem(key)
    return true
  } catch {
    // The current page can still retain the checkout attempt in memory.
    return false
  }
}

export function cartStorageKey(userId) {
  return 'tumble-cart:' + userId
}

export function cartCheckoutKey(userId, cartId) {
  return 'tumble-checkout:' + JSON.stringify([userId, cartId])
}

// A balance refresh must never silently change the split the resident chose.
// On retries the original request wins, even if it already spent the points.
export function checkoutPoints(totalCents, balance, chosen, request) {
  const availablePoints = Math.max(0, balance ?? 0)
  const selectedPoints = request ? (request.points_to_redeem ?? 0) : Math.min(chosen, totalCents)
  return {
    availablePoints,
    selectedPoints,
    needsReview: !request && selectedPoints > availablePoints,
    cashCents: Math.max(0, totalCents - selectedPoints),
  }
}
