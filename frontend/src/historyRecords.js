import { buildingFormat } from './buildingTime.js'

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

export function bookingSections(bookings, filter = 'all', now = new Date()) {
  const upcoming = []
  const past = []

  for (const [key, group] of checkoutGroups(bookings)) {
    const statuses = new Set(group.map(booking => bookingStatus(booking, now)))
    const isCurrent = statuses.has('active') || statuses.has('upcoming')
    const matches = filter === 'upcoming' ? isCurrent : statuses.has(filter)
    if (filter !== 'all' && !matches) continue

    let status = statuses.size === 1 ? [...statuses][0] : 'mixed'
    if (isCurrent) status = statuses.has('active') ? 'active' : 'upcoming'

    // An outage releases just that machine. The remaining checkout still
    // follows the normal rule that no cycle may have started.
    const remaining = group.filter(booking => !outageReason(booking))
    const canCancel = remaining.length > 0 && remaining.every(booking => bookingStatus(booking, now) === 'upcoming')
    const schedule = isCurrent ? remaining : group
    const records = isCurrent ? upcoming : past
    records.push({
      key,
      bookings: group,
      date: new Date(schedule[0].start_at),
      end: new Date(Math.max(...schedule.map(booking => Date.parse(booking.end_at)))),
      status,
      canCancel,
      cancelBookings: canCancel ? remaining : [],
      ...checkoutAmount(group),
    })
  }

  const sections = groupByMonth(past)
  if (upcoming.length) {
    sections.unshift(['Active and upcoming', upcoming.sort((a, b) => a.date - b.date)])
  }
  return sections
}

export function paymentSections(bookings, filter = 'all') {
  const events = new Map()

  function addEvent(key, booking, status, timestamp) {
    const eventKey = key + '-' + status
    const date = new Date(timestamp)
    const event = events.get(eventKey) ?? {
      key: eventKey, date, status, bookings: [], amountCents: 0,
    }
    if (date > event.date) event.date = date
    event.bookings.push(booking)
    event.amountCents += bookingAmount(booking, status).amountCents
    events.set(eventKey, event)
  }

  for (const [key, group] of checkoutGroups(bookings)) {
    for (const booking of group) {
      const payment = listedPayment(booking)
      if (!payment) continue

      // Older refunds have no cancellation details or separate refund timestamp.
      const legacyRefund = payment.status === 'refunded' && !booking.cancellation
      const status = legacyRefund ? 'refunded' : payment.paid_at ? 'paid' : 'pending'
      addEvent(key, booking, status, payment.paid_at ?? booking.start_at)

      if (booking.cancellation && payment.paid_at) {
        // Each machine outage is independent. A resident cancellation can
        // still span several machines with one rounded refund total.
        const when = booking.cancellation.cancelled_at
        const event = outageReason(booking) ? 'machine-' + booking.booking_id : Date.parse(when)
        addEvent(key + '-' + event, booking, 'refunded', when)
      }
    }
  }
  const records = [...events.values()]
  for (const record of records) {
    if (record.status === 'refunded' && !record.amountCents) record.status = 'no_refund'
  }
  return groupByMonth(records.filter(record => filter === 'all' || record.status === filter))
}
