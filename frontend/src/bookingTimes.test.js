import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookingStartAt, bookingStarts, hoursLabel, machineStarts } from './bookingTimes.js'

const hourOf = (stamp) => new Date(stamp).getHours()

test('a machine offers hourly starts whose cycle finishes by closing', () => {
  const washer = { open_hour: 7, close_hour: 22, duration_min: 35 }
  const starts = machineStarts(washer, ['2030-03-05'])
  assert.deepEqual(starts.map(hourOf), [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])

  const longDryer = { open_hour: 7, close_hour: 22, duration_min: 75 }
  assert.equal(hourOf(machineStarts(longDryer, ['2030-03-05']).at(-1)), 20)
})

test('a machine open 24 hours offers every hour, including late cycles', () => {
  const machine = { open_hour: 0, close_hour: 24, duration_min: 45 }
  assert.equal(machineStarts(machine, ['2030-03-05']).length, 24)
  assert.equal(hoursLabel(machine), 'Open 24 hours')
})

test('hours read as clock times', () => {
  assert.equal(hoursLabel({ open_hour: 7, close_hour: 22 }), '7 AM – 10 PM')
  assert.equal(hoursLabel({ open_hour: 0, close_hour: 12 }), '12 AM – 12 PM')
})

test('the catalog asks about every hour of each day', () => {
  assert.equal(bookingStarts(['2030-03-05', '2030-03-06']).length, 48)
})

test('old payment links with any hourly time label still resolve', () => {
  assert.equal(hourOf(bookingStartAt('2030-03-05', '2:00 PM')), 14)
  assert.equal(hourOf(bookingStartAt('2030-03-05', '8:00 AM')), 8)
  assert.equal(hourOf(bookingStartAt('2030-03-05', '12:00 AM')), 0)
  assert.equal(bookingStartAt('2030-03-05', '2:30 PM'), null)
  assert.equal(bookingStartAt('2030-02-30', '2:00 PM'), null)
})
