// Joins machine names as "Washer 2", "Washer 2 and Dryer 4" or
// "Washer 1, Washer 2 and Dryer 4".
export function listNames(names) {
  if (names.length < 2) return names.join('')
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]
}

export function expiredMessage(names) {
  const verb = names.length === 1 ? 'is' : 'are'
  return `Your 5-minute hold ran out, so ${listNames(names)} ${verb} no longer held for you. ` +
    'Check availability to hold the same times again, or choose Not now to clear your cart.'
}

// The popup shows as soon as the hold expires, but not during a payment
// attempt: that attempt keeps its own snapshot and finishes on its own.
export function showExpiredNotice({ expired, pending, paymentStarted }) {
  return Boolean(expired && !pending && !paymentStarted)
}
