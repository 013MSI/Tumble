import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookingSections, paymentSections } from './historyRecords.js'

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
  for (const records of [rows(bookingSections(items, 'all', now)), rows(paymentSections(items))]) {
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

test('partial refunds use stored cents and keep the original charge in its payment month', () => {
  const items = ['1.25', '1.26'].map((amount, index) => booking(index + 1, {
    status: 'cancelled',
    payment: { payment_id: index + 1, amount: '2.51', status: 'refunded', paid_at: paidAt },
    cancellation: { refund_amount: amount, refund_percent: 50, cancelled_at: cancelledAt },
  }))
  const [cancelled] = rows(bookingSections(items, 'cancelled', now))
  assert.equal(cancelled.amountLabel, 'refunded')
  assert.equal(cancelled.amountCents, 251)
  const sections = paymentSections(items)
  assert.equal(sections.length, 2)
  const events = rows(sections)
  assert.deepEqual(events.map(event => [event.status, event.amountCents, event.date]), [
    ['refunded', 251, new Date(cancelledAt)],
    ['paid', 502, new Date(paidAt)],
  ])
  assert.notEqual(events[0].key, events[1].key)
})

test('no-refund cancellations retain the paid charge and omit cancelled pending payments', () => {
  const paid = booking(1, {
    status: 'cancelled',
    cancellation: { refund_amount: '0.00', refund_percent: 0, cancelled_at: cancelledAt },
  })
  const pending = booking(2, {
    checkout_id: null, status: 'cancelled',
    payment: { payment_id: 2, amount: '2.51', status: 'pending', paid_at: null },
  })
  const events = rows(paymentSections([paid, pending]))
  assert.deepEqual(events.map(event => [event.status, event.amountCents]), [
    ['no_refund', 0], ['paid', 251],
  ])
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
  const [refund] = rows(paymentSections(items, 'refunded'))
  assert.equal(refund.amountCents, 1)
  assert.deepEqual(refund.bookings, items)
  assert.deepEqual(paymentSections(items, 'no_refund'), [])
  assert.equal(rows(paymentSections(items, 'paid'))[0].amountCents, 2)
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
