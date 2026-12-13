import test from 'node:test'
import assert from 'node:assert/strict'
import { newestUnreadId, notificationLink } from './notificationLink.js'

test('bell follows new unread IDs even when a reminder expires and the count stays the same', () => {
  const read = { notification_id: 10, read_at: '2026-12-12T10:00:00Z' }
  const first = { notification_id: 11, read_at: null }
  const next = { notification_id: 12, read_at: null }
  assert.equal(newestUnreadId([]), 0)
  assert.equal(newestUnreadId([read]), 0)
  assert.equal(newestUnreadId([first, read]), 11)
  assert.equal(newestUnreadId([read, next]), 12)
  assert.equal(newestUnreadId([next, first]), 12)
})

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

test('a manager alert opens its problem report', () => {
  assert.equal(notificationLink({ kind: 'problem_report', report_id: 9 }), '/manager/problems#report-9')
})

test('building announcements ring while unread and stay in the inbox without a link', () => {
  const announcement = { kind: 'building_announcement', notification_id: 23, read_at: null }
  assert.equal(notificationLink(announcement), null)
  assert.equal(newestUnreadId([announcement]), 23)
  assert.equal(newestUnreadId([{ ...announcement, read_at: '2026-12-12T12:00:00Z' }]), 0)
})

test('a resolved problem report opens the machines page', () => {
  assert.equal(notificationLink({ kind: 'problem_resolved' }), '/machines')
})
