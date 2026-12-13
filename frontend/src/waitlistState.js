// A disabled time may be a cart hold or maintenance. Only the server can
// confirm that reservations fill the entire day for this particular machine.
export function waitlistView(data, machineId, date) {
  const entries = data?.entries ?? []
  if (!machineId) {
    // The notification links to this list, so put time-sensitive offers first.
    const offersFirst = [...entries].sort((a, b) => Boolean(b.offer) - Boolean(a.offer))
    return { entries: offersFirst, canJoin: false }
  }

  const selected = entries.filter((entry) => entry.machine_id === machineId && entry.date === date)
  return { entries: selected, canJoin: data?.eligible === true && selected.length === 0 }
}

export function waitingStatus(entry) {
  if (!entry.machine_id || !entry.date) return 'This list is inactive. Choose a machine and date below to join again.'
  if (entry.offer) return 'This offer has expired.'
  return entry.position === 0 ? 'You’re next in line.' : `In line · ${entry.position} ahead of you`
}

// Measure elapsed time locally, but use the server's clock for the deadline.
export function offerTimeLeft(offer, serverTime, receivedAt, now) {
  const remaining = Date.parse(offer.expires_at) - Date.parse(serverTime) - (now - receivedAt)
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0
}
