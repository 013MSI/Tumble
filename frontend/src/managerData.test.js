import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  hoursProblem, initials, machineSchedule, reportPeriod, reservationTime, roomSummary,
} from './managerData.js'

test('the first machine and a healthy room each lead to the appropriate action', () => {
  assert.equal(roomSummary([]).query, '?add=1')
  const active = roomSummary([{ status: 'available' }, { status: 'in_use' }])
  assert.equal(active.query, '')
  assert.equal(active.action, 'View machines')
})

test('the dashboard targets one offline machine or filters both kinds of outage', () => {
  const dryer = { machine_id: 25, type: 'dryer', status: 'out_of_order' }
  const washer = { machine_id: 3, type: 'washer', status: 'maintenance' }
  const active = { status: 'in_use' }
  const single = roomSummary([dryer, active])
  assert.equal(single.action, 'Manage Dryer 25')
  assert.equal(single.query, '?machine=25')
  assert.equal(roomSummary([washer]).detail, 'Washer 3 is under maintenance.')
  const both = roomSummary([dryer, active, washer])
  assert.equal(both.query, '?status=offline')
  assert.equal(both.detail, '1 under maintenance · 1 unavailable')
})

test('report windows include the end date across a year boundary and leap day', () => {
  assert.deepEqual(reportPeriod(7, '2026-01-03'), { startDate: '2025-12-28', endDate: '2026-01-03' })
  assert.equal(reportPeriod(30, '2024-03-29').startDate, '2024-02-29')
})

test('reservation labels distinguish today from tomorrow in New York', () => {
  const now = new Date('2026-07-02T02:30:00Z')
  assert.equal(reservationTime('2026-07-02T03:50:00Z', now), '11:50 PM')
  assert.equal(reservationTime('2026-07-02T04:10:00Z', now), '12:10 AM on Jul 2')
  assert.equal(reservationTime('2026-12-12T04:10:00Z', new Date('2026-12-12T04:00:00Z')), '11:10 PM')
})

test('manager avatars show first and last initials for names with spaces', () => {
  assert.equal(initials('  maria  del Carmen  '), 'MC')
  assert.equal(initials('Sam'), 'S')
})

test('a machine schedule names an outage before any booking', () => {
  assert.equal(machineSchedule({ status: 'maintenance', next_booking_at: '2030-01-01T12:00:00Z' }), 'Offline for repairs')
  assert.equal(machineSchedule({ status: 'out_of_order' }), 'Out of service')
  assert.equal(machineSchedule({ status: 'available' }), 'No bookings')
  assert.match(machineSchedule({ status: 'in_use', active_booking_until: '2030-01-01T12:00:00Z' }), /^Until /)
  assert.match(machineSchedule({ status: 'available', next_booking_at: '2030-01-01T12:00:00Z' }), /^Next at /)
})

test('booking hours must close after opening and fit a whole cycle', () => {
  assert.equal(hoursProblem(7, 22, 45), '')
  assert.equal(hoursProblem(22, 7, 45), 'Closing time must be after opening time.')
  assert.equal(hoursProblem(7, 7, 45), 'Closing time must be after opening time.')
  assert.equal(hoursProblem(7, 8, 60), '')
  assert.match(hoursProblem(7, 8, '61'), /61-minute cycle/)
})
