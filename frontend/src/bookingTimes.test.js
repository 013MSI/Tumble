import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bookingDates, bookingStartAt, bookingStarts, hoursLabel, machineStarts } from './bookingTimes.js'
import { buildingDate, buildingInstant, buildingParts } from './buildingTime.js'

// Read hours on the building's clock, so these tests pass in any browser time zone (run with TZ=...).
const hourOf = (stamp) => buildingParts(stamp).hour

test('a machine offers hourly starts whose cycle finishes by closing', () => {
  const washer = { open_hour: 7, close_hour: 22, duration_min: 35 }
  const starts = machineStarts(washer, ['2030-03-05'])
  assert.deepEqual(starts.map(hourOf), [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21])

  const longDryer = { open_hour: 7, close_hour: 22, duration_min: 75 }
  assert.equal(hourOf(machineStarts(longDryer, ['2030-03-05']).at(-1)), 20)
})

test('starts are New York wall-clock times, whatever the browser time zone', () => {
  const washer = { open_hour: 7, close_hour: 22, duration_min: 35 }
  // 7 AM EST is 12:00 UTC in winter; 7 AM EDT is 11:00 UTC in summer.
  assert.equal(machineStarts(washer, ['2030-01-15'])[0], '2030-01-15T12:00:00Z')
  assert.equal(machineStarts(washer, ['2030-07-15'])[0], '2030-07-15T11:00:00Z')
  assert.equal(machineStarts(washer, ['2030-07-15']).at(-1), '2030-07-16T01:00:00Z')
  assert.equal(bookingStartAt('2030-07-15', '2:00 PM'), '2030-07-15T18:00:00Z')
})

test('daylight saving days keep the right hours', () => {
  const allDay = { open_hour: 0, close_hour: 24, duration_min: 30 }
  // 2 AM does not exist on the spring-forward day; 1 AM is not repeated on the fall-back day.
  const spring = machineStarts(allDay, ['2030-03-10']).map(hourOf)
  assert.equal(spring.length, 23)
  assert.ok(!spring.includes(2))
  assert.equal(machineStarts(allDay, ['2030-11-03']).length, 24)

  const washer = { open_hour: 7, close_hour: 22, duration_min: 35 }
  assert.equal(machineStarts(washer, ['2030-03-10'])[0], '2030-03-10T11:00:00Z')
  assert.equal(machineStarts(washer, ['2030-11-03'])[0], '2030-11-03T12:00:00Z')
})

test('booking dates follow the building calendar', () => {
  // 11:30 PM on Mar 4 in New York is already Mar 5 in UTC and in Tokyo.
  assert.deepEqual(bookingDates(new Date('2030-03-05T04:30:00Z'), 3), ['2030-03-05', '2030-03-06', '2030-03-07'])
  assert.deepEqual(bookingDates(new Date('2030-12-30T17:00:00Z'), 3), ['2030-12-31', '2031-01-01', '2031-01-02'])
  const month = bookingDates(new Date('2030-12-30T17:00:00Z'))
  assert.equal(month.length, 30)
  assert.equal(month.at(-1), '2031-01-29')
  assert.equal(buildingDate('2030-03-05T04:30:00Z'), '2030-03-04')
})

test('closing at midnight lands on the next day', () => {
  assert.equal(buildingInstant('2030-03-05', 24).toISOString(), '2030-03-06T05:00:00.000Z')
  assert.equal(buildingInstant('2030-02-30', 9), null)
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
