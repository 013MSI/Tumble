import test from 'node:test'
import assert from 'node:assert/strict'
import { notificationLink } from './notificationLink.js'

test('booking reminders open the matching current booking and refunds open its history', () => {
  for (const kind of ['booking_soon', 'checkin_closing']) {
    assert.equal(notificationLink({ kind, booking_id: 7 }), '/book#booking-7')
  }
  for (const kind of ['machine_cancelled', 'cycle_done']) {
    assert.equal(notificationLink({ kind, booking_id: 7 }), '/history?booking=7')
  }
})

test('only a current offer links to the waitlist and legacy alerts stay readable', () => {
  assert.equal(notificationLink({ kind: 'waitlist_offer', offer_id: 4 }), '/book#waitlist')
  assert.equal(notificationLink({ kind: 'waitlist_offer', offer_id: null }), null)
  assert.equal(notificationLink({ kind: 'booking_soon' }), null)
})
