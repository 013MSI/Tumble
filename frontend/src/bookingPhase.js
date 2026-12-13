// Where a booking is in its life, worked out from the booking the server sent and the current time.
//
// The server is the source of truth (it stores `status`, `checked_in_at` and `cycle_ends_at`). This
// only lets the screen move on by itself between fetches: a check-in window opening or closing, or a
// countdown reaching zero. CurrentBookings re-fetches whenever the phase changes so the two agree.

export const PHASE_LABELS = {
  upcoming: 'Booked',
  check_in_open: 'Check-in open',
  in_progress: 'In progress',
  completed: 'Completed',
}

// nowMs must be on the server's clock: Date.now() + (server_time - Date.now() when it was fetched).
export function getPhase(booking, nowMs) {
  if (booking.status === 'completed') return { phase: 'completed' }
  if (booking.status === 'forfeited') return { phase: 'forfeited' }

  if (booking.checked_in_at) {
    const remainingMs = Date.parse(booking.cycle_ends_at) - nowMs
    if (remainingMs <= 0) return { phase: 'completed' }
    return { phase: 'in_progress', remainingMs }
  }

  const opensAt = Date.parse(booking.check_in_opens_at)
  const closesAt = Date.parse(booking.check_in_closes_at)
  if (nowMs > closesAt || nowMs >= Date.parse(booking.end_at)) return { phase: 'forfeited' }
  if (nowMs >= opensAt) return { phase: 'check_in_open', closesInMs: closesAt - nowMs }
  return { phase: 'upcoming', opensInMs: opensAt - nowMs }
}

// The server allows cancelling until the start time, whenever check-in opens.
export function canCancelBooking(booking, nowMs) {
  return booking.status === 'booked' && !booking.checked_in_at && nowMs < Date.parse(booking.start_at)
}

// Use the same server-adjusted clock as check-in so a missed booking drops
// off the Book tab even before the next response confirms the forfeit.
export function currentBookingCards(bookings, nowMs) {
  return bookings
    .map(booking => ({ booking, state: getPhase(booking, nowMs) }))
    .filter(({ state }) => state.phase !== 'forfeited')
}

// 2112000 -> "35:12", 3725000 -> "1:02:05". Rounds up so the display never shows 0:00 before the end.
export function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (value) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}
