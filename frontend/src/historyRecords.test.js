import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookingSections, cancellationMessage, outageReason, paymentStates, receiptDetails, sameBookingIds } from './historyRecords.js'

const now = new Date('2026-12-07T18:00:00Z')
const paidAt = '2026-11-30T18:00:00Z'
const cancelledAt = '2026-12-07T17:00:00Z'

function booking(id, overrides = {}) {
  return {
    booking_id: id,
    checkout_id: 'checkout-a',
    machine_id: id,
    machine_type: 'washer',
    status: 'booked',
    start_at: '2026-12-07T19:00:00Z',
    end_at: '2026-12-07T19:35:00Z',
    payment: { payment_id: id, amount: '2.51', status: 'paid', paid_at: paidAt },
    ...overrides,
  }
}

function rows(sections) {
  return sections.flatMap(([, records]) => records)
}

function outage(id, reason = 'maintenance', when = cancelledAt) {
  return booking(id, {
    status: 'cancelled',
    payment: { payment_id: id, amount: '2.51', status: 'refunded', paid_at: paidAt },
    cancellation: { reason, refund_amount: '2.51', refund_percent: 100, cancelled_at: when },
  })
}

test('an interrupted washer moves out of upcoming while the remaining dryer can be cancelled', () => {
  const washer = outage(1, 'maintenance', '2026-12-07T19:03:00Z')
  const dryer = booking(2, {
    machine_type: 'dryer', start_at: '2026-12-07T19:35:00Z', end_at: '2026-12-07T20:20:00Z',
  })
  const items = [washer, dryer]
  const between = new Date('2026-12-07T19:10:00Z')
  const sections = bookingSections(items, 'all', between)
  assert.equal(sections[0][0], 'Active and upcoming')
  assert.deepEqual(sections[0][1].map(row => row.bookings), [[dryer]])
  assert.deepEqual(rows(sections.slice(1)).map(row => row.bookings), [[washer]])
  const [record] = rows(bookingSections(items, 'upcoming', between))
  assert.deepEqual(record.bookings, [dryer])
  assert.equal(record.date.getTime(), Date.parse(dryer.start_at))
  assert.equal(record.amountCents, 251)
  assert.equal(record.amountLabel, 'paid')
  assert.equal(record.canCancel, true)
  assert.deepEqual(record.cancelBookings, [dryer])
  const [refund] = rows(bookingSections(items, 'cancelled', between))
  assert.deepEqual(refund.bookings, [washer])
  assert.equal(refund.amountLabel, 'refunded')
  assert.notEqual(refund.key, record.key)
  assert.equal(outageReason(washer), 'Machine under maintenance')
  assert.equal(outageReason(dryer), '')
  assert.equal(rows(bookingSections(items, 'all', new Date(dryer.start_at)))[0].canCancel, false)
})

test('machine refunds and a later resident refund add up on one row under Refunded', () => {
  const one = outage(1)
  const two = outage(2, 'out_of_order')
  const three = booking(3, {
    status: 'cancelled',
    payment: { payment_id: 3, amount: '2.51', status: 'refunded', paid_at: paidAt },
    cancellation: { refund_amount: '1.26', refund_percent: 50, cancelled_at: '2026-12-07T18:00:00Z' },
  })
  const items = [one, two, three]
  const [record] = rows(bookingSections(items, 'refunded', now))
  assert.deepEqual(record.bookings, items)
  assert.equal(record.amountCents, 628)
  assert.equal(record.amountLabel, 'refunded')
  assert.deepEqual(rows(bookingSections(items, 'paid', now)), [])
  assert.equal(outageReason(two), 'Machine unavailable')
  assert.equal(outageReason(three), '')
  assert.equal(rows(bookingSections([one, two], 'all', now))[0].canCancel, false)
})

test('a cancellation quote must include exactly the reviewed bookings even when the total is unchanged', () => {
  const reviewed = [booking(1), booking(2)]
  assert.equal(sameBookingIds(reviewed, [{ booking_id: 2 }, { booking_id: 1 }]), true)
  assert.equal(sameBookingIds(reviewed, [{ booking_id: 1 }]), false)
  assert.equal(sameBookingIds(reviewed, [{ booking_id: 1 }, { booking_id: 3 }]), false)
})

test('receipt uses fresh history to show partial and full refunds without losing unaffected machines', () => {
  const receipt = {
    checkout_id: 'checkout-a', total: '5.02',
    bookings: [{ booking_id: 1, amount: '2.51' }, { booking_id: 2, amount: '2.51' }],
  }
  const partial = receiptDetails(receipt, [booking(2), outage(1)])
  assert.deepEqual(partial.bookings.map(line => line.status), ['cancelled', 'booked'])
  assert.equal(partial.refundedCents, 251)
  assert.equal(partial.netCents, 251)
  const full = receiptDetails(receipt, [outage(1), outage(2)])
  assert.equal(full.refundedCents, 502)
  assert.equal(full.netCents, 0)
  assert.equal(receiptDetails(receipt, [outage(1)]), null)
  assert.equal(receiptDetails(receipt, [outage(1), booking(2, { checkout_id: 'other' })]), null)
})

test('one checkout has one stable row with machines ordered by start, then booking ID', () => {
  const dryer = booking(1, {
    machine_type: 'dryer', start_at: '2026-12-07T19:35:00Z', end_at: '2026-12-07T20:20:00Z',
  })
  const items = [dryer, booking(5), booking(4), booking(3), booking(2)]
  const records = rows(bookingSections(items, 'all', now))
  assert.equal(records.length, 1)
  const [record] = records
  assert.deepEqual(record.bookings.map(item => item.booking_id), [2, 3, 4, 5, 1])
  assert.deepEqual(record.date, new Date(items[1].start_at))
  assert.deepEqual(record.end, new Date(dryer.end_at))
  assert.equal(record.amountCents, 1255)
  assert.equal(record.amountLabel, 'paid')
  assert.equal(record.key, rows(bookingSections([...items].reverse(), 'all', now))[0].key)
})

test('legacy bookings without checkout IDs stay separate even at the same time', () => {
  const items = [booking(1, { checkout_id: null }), booking(2, { checkout_id: null })]
  for (const records of [rows(bookingSections(items, 'all', now)), rows(bookingSections(items, 'paid', now))]) {
    assert.equal(records.length, 2)
    assert.notEqual(records[0].key, records[1].key)
    assert.ok(records.every(record => record.bookings.length === 1))
  }
})

test('the first machine starting ends cancellation for the whole checkout', () => {
  const first = booking(1)
  const later = booking(2, { start_at: '2026-12-07T20:00:00Z', end_at: '2026-12-07T20:35:00Z' })
  const items = [later, first]
  const [upcoming] = rows(bookingSections(items, 'upcoming', now))
  assert.equal(upcoming.status, 'upcoming')
  assert.equal(upcoming.canCancel, true)
  const [active] = rows(bookingSections(items, 'upcoming', new Date(first.start_at)))
  assert.equal(active.status, 'active')
  assert.equal(active.canCancel, false)
  assert.equal(active.bookings.length, 2)
})

test('a matching machine keeps its entire mixed checkout visible under each status filter', () => {
  const items = [booking(1, { status: 'completed' }), booking(2, { status: 'forfeited' })]
  const after = new Date('2026-12-07T21:00:00Z')
  for (const filter of ['completed', 'forfeited']) {
    const [record] = rows(bookingSections(items, filter, after))
    assert.equal(record.status, 'mixed')
    assert.deepEqual(record.bookings, items)
    assert.equal(record.canCancel, false)
  }
  assert.deepEqual(rows(bookingSections(items, 'cancelled', after)), [])
  assert.deepEqual(rows(bookingSections(items, 'upcoming', after)), [])
})

test('partial refunds use stored cents and show under Refunded, not No refund', () => {
  const items = ['1.25', '1.26'].map((amount, index) => booking(index + 1, {
    status: 'cancelled',
    payment: { payment_id: index + 1, amount: '2.51', status: 'refunded', paid_at: paidAt },
    cancellation: { refund_amount: amount, refund_percent: 50, cancelled_at: cancelledAt },
  }))
  const [cancelled] = rows(bookingSections(items, 'cancelled', now))
  assert.equal(cancelled.amountLabel, 'refunded')
  assert.equal(cancelled.amountCents, 251)
  assert.deepEqual(rows(bookingSections(items, 'refunded', now)), [cancelled])
  assert.deepEqual(rows(bookingSections(items, 'no_refund', now)), [])
})

test('no-refund cancellations show under No refund and cancelled pending payments under nothing', () => {
  const paid = booking(1, {
    status: 'cancelled',
    cancellation: { refund_amount: '0.00', refund_percent: 0, cancelled_at: cancelledAt },
  })
  const pending = booking(2, {
    checkout_id: null, status: 'cancelled',
    payment: { payment_id: 2, amount: '2.51', status: 'pending', paid_at: null },
  })
  assert.deepEqual([...paymentStates([paid])], ['no_refund'])
  assert.deepEqual([...paymentStates([pending])], [])
  const [record] = rows(bookingSections([paid, pending], 'no_refund', now))
  assert.deepEqual(record.bookings, [paid])
  assert.deepEqual(rows(bookingSections([paid, pending], 'pending', now)), [])
})

test('a zero-cent line stays part of the checkout refund and its filter', () => {
  const items = ['0.01', '0.00'].map((refund, index) => booking(index + 1, {
    status: 'cancelled',
    payment: { amount: '0.01', status: index ? 'paid' : 'refunded', paid_at: paidAt },
    cancellation: { refund_amount: refund, refund_percent: 50, cancelled_at: cancelledAt },
  }))
  const [record] = rows(bookingSections(items))
  assert.equal(record.amountCents, 1)
  assert.equal(record.amountLabel, 'refunded')
  assert.deepEqual(rows(bookingSections(items, 'refunded')), [record])
  assert.deepEqual(rows(bookingSections(items, 'no_refund')), [])
})

test('a finished cycle cannot hide a remaining slot or allow checkout cancellation', () => {
  const first = booking(1, { status: 'completed' })
  const later = booking(2, { start_at: '2026-12-07T20:00:00Z', end_at: '2026-12-07T20:35:00Z' })
  const items = [first, later]
  const between = new Date('2026-12-07T19:40:00Z')
  const [record] = rows(bookingSections(items, 'upcoming', between))
  assert.equal(record.status, 'upcoming')
  assert.equal(record.canCancel, false)
  assert.deepEqual(record.bookings, items)
  assert.deepEqual(rows(bookingSections(items, 'completed', between)), [record])
  const [current] = rows(bookingSections(items, 'all', new Date(later.start_at)))
  assert.equal(current.status, 'active')
  assert.equal(current.key, record.key)
})

test('each machine that has not started can be cancelled on its own', () => {
  const washer = booking(1)
  const dryer = booking(2, { machine_type: 'dryer', start_at: '2026-12-07T19:35:00Z', end_at: '2026-12-07T20:20:00Z' })
  const [both] = rows(bookingSections([washer, dryer], 'all', now))
  assert.deepEqual(both.cancelBookings, [washer, dryer])
  assert.deepEqual(both.cancelEach, [washer, dryer])

  // Once the washer is running, only the dryer can go, and only on its own.
  const [running] = rows(bookingSections([washer, dryer], 'all', new Date(washer.start_at)))
  assert.equal(running.canCancel, false)
  assert.deepEqual(running.cancelEach, [dryer])

  // After cancelling the washer alone, "Cancel all" covers just the dryer.
  const cancelledWasher = booking(1, {
    status: 'cancelled',
    payment: { payment_id: 1, amount: '2.51', status: 'refunded', paid_at: paidAt },
    cancellation: { refund_amount: '2.51', refund_percent: 100, cancelled_at: cancelledAt },
  })
  const [rest, refunded] = rows(bookingSections([cancelledWasher, dryer], 'all', now))
  assert.deepEqual(refunded.bookings, [cancelledWasher])
  assert.deepEqual(rest.bookings, [dryer])
  assert.equal(rest.status, 'upcoming')
  assert.deepEqual(rest.cancelBookings, [dryer])
  assert.deepEqual(rest.cancelEach, [])
  assert.equal(rest.date.getTime(), Date.parse(dryer.start_at))

  const [single] = rows(bookingSections([booking(3, { checkout_id: null })], 'all', now))
  assert.deepEqual(single.cancelEach, [])
})

test('payment filters find paid and pending checkouts alongside the booking filters', () => {
  const paid = booking(1)
  const pending = booking(2, {
    checkout_id: 'checkout-b',
    payment: { payment_id: 2, amount: '2.51', status: 'pending', paid_at: null },
  })
  const items = [paid, pending]
  assert.deepEqual(rows(bookingSections(items, 'paid', now)).map(row => row.bookings), [[paid]])
  assert.deepEqual(rows(bookingSections(items, 'pending', now)).map(row => row.bookings), [[pending]])
  assert.equal(rows(bookingSections(items, 'upcoming', now)).length, 2)
  assert.equal(rows(bookingSections(items, 'all', now)).length, 2)
})

test('the cancellation message totals refunds and mentions returned points only when there are some', () => {
  const refunded = amount => ({ cancellation: { refund_amount: amount } })
  assert.equal(cancellationMessage([refunded('2.51')], 0), 'Booking cancelled. $2.51 simulated refund recorded.')
  assert.equal(cancellationMessage([refunded('0.00')], 0), 'Booking cancelled. No refund issued.')
  assert.equal(
    cancellationMessage([refunded('1.10'), refunded('2.20')], 1200),
    '2 bookings cancelled. $3.30 simulated refund recorded. 1,200 points returned.',
  )
})
