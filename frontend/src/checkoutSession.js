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
