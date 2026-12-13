import { buildingFormat } from './buildingTime.js'
import { money } from './cart.js'

const monthFormat = buildingFormat({ month: 'long', year: 'numeric' })

function groupByMonth(records) {
  const months = new Map()
  for (const record of records.sort((a, b) => b.date - a.date)) {
    const month = monthFormat.format(record.date)
    if (!months.has(month)) months.set(month, [])
    months.get(month).push(record)
  }
  return [...months]
}

function checkoutGroups(bookings) {
  const groups = new Map()
  for (const booking of bookings) {
    const key = booking.checkout_id ? 'checkout-' + booking.checkout_id : 'booking-' + booking.booking_id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(booking)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at) || a.booking_id - b.booking_id)
  }
  return groups
}

function listedPayment(booking) {
  if (booking.status === 'cancelled' && booking.payment?.status === 'pending') return null
  return booking.payment
}

function cents(value) {
  return Math.round(Number(value) * 100)
}

export function bookingAmount(booking, eventStatus) {
  const payment = listedPayment(booking)
  if (!payment) return { amountCents: null, amountLabel: null }
  if (booking.cancellation && payment.paid_at && eventStatus !== 'paid') {
    const amountCents = cents(booking.cancellation.refund_amount)
    return { amountCents, amountLabel: amountCents ? 'refunded' : 'no refund' }
  }
  return { amountCents: cents(payment.cash_amount ?? payment.amount), amountLabel: eventStatus ?? payment.status }
}

function checkoutAmount(group) {
  const lines = group.map(booking => bookingAmount(booking)).filter(line => line.amountCents !== null)
  if (!lines.length) return { amountCents: null, amountLabel: null }

  // A partial refund can allocate zero cents to one machine. Sum the whole
  // refund before deciding whether this checkout received any money back.
  const labels = new Set(lines.map(line => line.amountLabel === 'no refund' ? 'refunded' : line.amountLabel))
  if (labels.size > 1) {
    const refunded = lines.reduce((sum, line) => sum + (line.amountLabel === 'refunded' ? line.amountCents : 0), 0)
    if (refunded > 0) return { amountCents: refunded, amountLabel: 'refunded' }
    return { amountCents: null, amountLabel: 'See details' }
  }

  const amountCents = lines.reduce((sum, line) => sum + line.amountCents, 0)
  const amountLabel = labels.has('refunded') && !amountCents ? 'no refund' : [...labels][0]
  return { amountCents, amountLabel }
}

export function bookingStatus(booking, now) {
  if (booking.status !== 'booked') return booking.status
  if (Date.parse(booking.start_at) > now) return 'upcoming'
  return Date.parse(booking.end_at) > now ? 'active' : 'booked'
}

export function outageReason(booking) {
  if (booking.cancellation?.reason === 'maintenance') return 'Machine under maintenance'
  if (booking.cancellation?.reason === 'out_of_order') return 'Machine unavailable'
  return ''
}

export function sameBookingIds(bookings, quoted) {
  const ids = new Set(quoted.map(booking => booking.booking_id))
  return quoted.length === bookings.length && bookings.every(booking => ids.has(booking.booking_id))
}

export function cancellationLabel(count) {
  return count === 1 ? 'Cancel booking' : `Cancel all ${count} bookings`
}

// What a resident is told once their bookings are cancelled.
export function cancellationMessage(bookings, pointsReturned) {
  const refundCents = bookings.reduce((sum, booking) => sum + cents(booking.cancellation?.refund_amount ?? 0), 0)
  return (bookings.length === 1 ? 'Booking cancelled.' : `${bookings.length} bookings cancelled.`)
    + (refundCents > 0 ? ` ${money.format(refundCents / 100)} simulated refund recorded.` : ' No refund issued.')
    + (pointsReturned > 0 ? ` ${pointsReturned.toLocaleString()} points returned.` : '')
}

export function receiptDetails(receipt, history) {
  // Keep the original order and price, but never use a cached status after an outage.
  const byId = new Map(history.map(booking => [booking.booking_id, booking]))
  const bookings = []
  let refundedCents = 0
  for (const line of receipt.bookings) {
    const current = byId.get(line.booking_id)
    if (!current || current.checkout_id !== receipt.checkout_id) return null
    const { amountLabel, amountCents } = bookingAmount(current)
    if (amountLabel === 'refunded') refundedCents += amountCents
    bookings.push({ ...current, amount: line.amount })
  }
  return { bookings, refundedCents, netCents: cents(receipt.cash_paid ?? receipt.total) - refundedCents }
}

export const bookingFilters = ['upcoming', 'completed', 'cancelled', 'forfeited']
export const paymentFilters = ['paid', 'pending', 'refunded', 'no_refund']

// The payment states a checkout row can be found under. A refund counts as
// "refunded" if any money came back across the checkout, else "no refund".
export function paymentStates(group) {
  const states = new Set()
  let refundLines = 0
  let refundedCents = 0
  for (const line of group.map(booking => bookingAmount(booking))) {
    if (line.amountLabel === 'paid' || line.amountLabel === 'pending') states.add(line.amountLabel)
    if (line.amountLabel === 'refunded' || line.amountLabel === 'no refund') {
      refundLines += 1
      if (line.amountLabel === 'refunded') refundedCents += line.amountCents
    }
  }
  if (refundLines) states.add(refundedCents > 0 ? 'refunded' : 'no_refund')
  return states
}

function checkoutRecord(key, group, now) {
  const statuses = new Set(group.map(booking => bookingStatus(booking, now)))
  const isCurrent = statuses.has('active') || statuses.has('upcoming')
  let status = statuses.size === 1 ? [...statuses][0] : 'mixed'
  if (isCurrent) status = statuses.has('active') ? 'active' : 'upcoming'

  // "Cancel all" covers the machines still booked while none has started.
  const open = group.filter(booking => !outageReason(booking) && booking.status !== 'cancelled')
  const isUpcoming = booking => bookingStatus(booking, now) === 'upcoming'
  const canCancel = open.length > 0 && open.every(isUpcoming)
  const schedule = isCurrent ? open : group
  return {
    key,
    bookings: group,
    statuses,
    isCurrent,
    date: new Date(schedule[0].start_at),
    end: new Date(Math.max(...schedule.map(booking => Date.parse(booking.end_at)))),
    status,
    canCancel,
    cancelBookings: canCancel ? open : [],
    // Each machine that hasn't started can also be cancelled on its own,
    // unless it is the only one left (then "Cancel all" is the same thing).
    cancelEach: open.length > 1 || !canCancel ? open.filter(isUpcoming) : [],
    ...checkoutAmount(group),
  }
}

// One row per checkout. While a checkout is still active or upcoming, its
// cancelled machines (by the resident or an outage) get their own row with
// the past bookings. `filter` is 'all', a booking status or a payment state.
export function bookingSections(bookings, filter = 'all', now = new Date()) {
  const upcoming = []
  const past = []

  for (const [key, group] of checkoutGroups(bookings)) {
    const live = group.some(booking => ['active', 'upcoming'].includes(bookingStatus(booking, now)))
    const kept = group.filter(booking => booking.status !== 'cancelled')
    const parts = live && kept.length < group.length
      ? [[key, kept], [key + '-cancelled', group.filter(booking => booking.status === 'cancelled')]]
      : [[key, group]]

    for (const [partKey, part] of parts) {
      const { statuses, isCurrent, ...record } = checkoutRecord(partKey, part, now)
      const matches = paymentFilters.includes(filter) ? paymentStates(part).has(filter)
        : filter === 'upcoming' ? isCurrent : statuses.has(filter)
      if (filter !== 'all' && !matches) continue
      ;(isCurrent ? upcoming : past).push(record)
    }
  }

  const sections = groupByMonth(past)
  if (upcoming.length) {
    sections.unshift(['Active and upcoming', upcoming.sort((a, b) => a.date - b.date)])
  }
  return sections
}
