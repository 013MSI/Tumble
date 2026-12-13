// Run with: node --test frontend/src/bookingPhase.test.js   (no extra dependencies)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canCancelBooking, currentBookingCards, formatDuration, getPhase } from './bookingPhase.js'

const MIN = 60 * 1000
const start = Date.parse('2026-12-07T19:00:00Z')

function booking(overrides = {}) {
  return {
    status: 'booked',
    start_at: '2026-12-07T19:00:00Z',
    end_at: '2026-12-07T19:35:00Z',
    check_in_opens_at: '2026-12-07T19:00:00Z',
    check_in_closes_at: '2026-12-07T19:05:00Z',
    checked_in_at: null,
    cycle_ends_at: null,
    ...overrides,
  }
}

test('before the window opens the booking is upcoming', () => {
  const result = getPhase(booking(), start - MIN)
  assert.equal(result.phase, 'upcoming')
  assert.equal(result.opensInMs, MIN)
})

test('check-in is open from the start time until 5 minutes after it', () => {
  assert.equal(getPhase(booking(), start - 1).phase, 'upcoming')
  assert.equal(getPhase(booking(), start).phase, 'check_in_open')
  const last = getPhase(booking(), start + 5 * MIN)
  assert.equal(last.phase, 'check_in_open')
  assert.equal(last.closesInMs, 0)
})

test('a booking can be cancelled until it starts, even if check-in opens earlier', () => {
  const early = booking({ check_in_opens_at: '2026-12-07T18:50:00Z' })
  assert.equal(getPhase(early, start - MIN).phase, 'check_in_open')
  assert.equal(canCancelBooking(early, start - MIN), true)
  assert.equal(canCancelBooking(early, start - 1), true)
  assert.equal(canCancelBooking(early, start), false)
  assert.equal(canCancelBooking(booking({ checked_in_at: '2026-12-07T18:55:00Z' }), start - MIN), false)
  assert.equal(canCancelBooking(booking({ status: 'completed' }), start - MIN), false)
})

test('without a check-in the booking is forfeited once the window closes', () => {
  assert.equal(getPhase(booking(), start + 5 * MIN + 1).phase, 'forfeited')
  assert.equal(getPhase(booking({ status: 'forfeited' }), start - 60 * MIN).phase, 'forfeited')
})

test('Current bookings hides only forfeits, preserving other bookings on the same machine', () => {
  const missed = booking({ machine_id: 1, status: 'forfeited' })
  const next = booking({ machine_id: 1 })
  const running = booking({ checked_in_at: '2026-12-07T18:50:00Z', cycle_ends_at: next.start_at })
  const completed = booking({ status: 'completed' })
  const cards = currentBookingCards([missed, next, running, completed], start - MIN)
  assert.deepEqual(cards.map(card => card.booking), [next, running, completed])
  assert.deepEqual(currentBookingCards([missed], start - MIN), [])
})

test('the last card disappears as soon as its check-in window passes, before the next poll', () => {
  const rows = [booking()]
  assert.equal(currentBookingCards(rows, start + 5 * MIN)[0].state.phase, 'check_in_open')
  assert.deepEqual(currentBookingCards(rows, start + 5 * MIN + 1), [])
})

test('a short reservation can expire before the five-minute window', () => {
  const shortBooking = booking({
    end_at: '2026-12-07T19:01:00Z',
    check_in_closes_at: '2026-12-07T19:01:00Z',
  })
  assert.equal(getPhase(shortBooking, start + MIN - 1).phase, 'check_in_open')
  assert.equal(getPhase(shortBooking, start + MIN).phase, 'forfeited')
})

test('after late check-in the cycle counts down to the scheduled end', () => {
  const checkedIn = booking({
    checked_in_at: '2026-12-07T19:01:00Z',
    cycle_ends_at: '2026-12-07T19:35:00Z',
  })
  const running = getPhase(checkedIn, start + 11 * MIN)
  assert.equal(running.phase, 'in_progress')
  assert.equal(running.remainingMs, 24 * MIN)
  // A checked-in booking is never forfeited, however late it gets.
  assert.equal(getPhase(checkedIn, start + 30 * MIN).phase, 'in_progress')
  assert.equal(getPhase(checkedIn, start + 35 * MIN).phase, 'completed')
  assert.equal(getPhase(booking({ status: 'completed' }), start).phase, 'completed')
})

test('formatDuration', () => {
  assert.equal(formatDuration(35 * MIN), '35:00')
  assert.equal(formatDuration(35 * MIN + 12 * 1000), '35:12')
  assert.equal(formatDuration(1), '0:01')
  assert.equal(formatDuration(0), '0:00')
  assert.equal(formatDuration(-5000), '0:00')
  assert.equal(formatDuration(62 * MIN + 5000), '1:02:05')
})
