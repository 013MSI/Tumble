import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildingsCsv, chartBuckets, devFilters, periodChange, periodDays, periodQuery, visibleBuildings,
} from './devData.js'

test('the period comes from the URL and falls back to the last 7 days', () => {
  assert.deepEqual(devFilters('?start=2026-11-01&end=2026-11-30', '2026-12-12'),
    { startDate: '2026-11-01', endDate: '2026-11-30' })
  for (const query of ['', '?start=2026-12-01', '?start=2026-12-10&end=2026-12-01',
    '?start=2026-02-30&end=2026-03-01', '?start=2024-01-01&end=2026-01-01', '?start=12/01/2026&end=2026-12-02']) {
    assert.deepEqual(devFilters(query, '2026-12-12'), { startDate: '2026-12-06', endDate: '2026-12-12' }, query)
  }
  assert.equal(periodDays({ startDate: '2025-12-13', endDate: '2026-12-12' }), 365)
  assert.equal(periodQuery({ startDate: '2026-12-06', endDate: '2026-12-12' }, { id: 4 }),
    '?id=4&start=2026-12-06&end=2026-12-12')
})

function days(count, net = '0.10') {
  return Array.from({ length: count }, (_, index) => ({
    date: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10),
    tumble_commission: net, revenue: '1.00', paid_bookings: 1,
  }))
}

test('long periods are charted by week without floating-point drift', () => {
  const short = chartBuckets(days(31))
  assert.equal(short.unit, 'day')
  assert.equal(short.buckets.length, 31)

  const long = chartBuckets(days(30).concat(days(10, '-0.30').map((day, index) => ({
    ...day, date: new Date(Date.UTC(2026, 0, 31 + index)).toISOString().slice(0, 10),
  }))))
  assert.equal(long.unit, 'week')
  assert.equal(long.buckets.length, 6)
  // 40 days: a partial first week of 5 days, then five whole weeks ending on the last day.
  assert.deepEqual(long.buckets[0], { start: '2026-01-01', end: '2026-01-05', net: 0.5, revenue: 5, bookings: 5 })
  assert.deepEqual(long.buckets.at(-1), { start: '2026-02-03', end: '2026-02-09', net: -2.1, revenue: 7, bookings: 7 })
  // Four +$0.10 days and three -$0.30 days.
  assert.equal(long.buckets[4].net, -0.5)
})

test('change against the previous period', () => {
  assert.deepEqual(periodChange('15.00', '10.00'), { delta: 5, percent: 50, direction: 'up' })
  assert.deepEqual(periodChange('-0.60', '0.40'), { delta: -1, percent: -250, direction: 'down' })
  assert.deepEqual(periodChange('2.00', '0.00'), { delta: 2, percent: null, direction: 'up' })
  assert.deepEqual(periodChange('0.00', '-1.00'), { delta: 1, percent: null, direction: 'up' })
  assert.deepEqual(periodChange('0.10', '0.10'), { delta: 0, percent: 0, direction: 'flat' })
})

const buildings = [
  { name: 'Harlem Heights', address: '1 Lenox Ave', resident_count: 10, active_residents: 2,
    created_at: null, last_paid_at: '2026-12-10T10:00:00Z', totals: { tumble_commission: '1.20', revenue: '9.00' } },
  { name: 'astoria lofts', address: '9 Ditmars Blvd', resident_count: 4, active_residents: 4,
    created_at: '2026-11-02T00:00:00Z', last_paid_at: null, totals: { tumble_commission: '-0.60', revenue: '3.00' } },
  { name: 'Bronx Commons', address: '5 Grand Concourse', resident_count: 7, active_residents: 0,
    created_at: '2026-06-02T00:00:00Z', last_paid_at: null, totals: { tumble_commission: '1.20', revenue: '0.00' } },
]

test('buildings can be searched and sorted', () => {
  const names = (options) => visibleBuildings(buildings, options).map((row) => row.name)
  assert.deepEqual(names(), ['Harlem Heights', 'Bronx Commons', 'astoria lofts'])
  assert.deepEqual(names({ sort: 'name' }), ['astoria lofts', 'Bronx Commons', 'Harlem Heights'])
  assert.deepEqual(names({ sort: 'active' }), ['astoria lofts', 'Harlem Heights', 'Bronx Commons'])
  assert.deepEqual(names({ sort: 'joined' }), ['astoria lofts', 'Bronx Commons', 'Harlem Heights'])
  assert.deepEqual(names({ sort: 'recent' }), ['Harlem Heights', 'astoria lofts', 'Bronx Commons'])
  assert.deepEqual(names({ search: '  DITMARS ' }), ['astoria lofts'])
  assert.deepEqual(names({ search: 'zzz' }), [])
})

test('the buildings CSV neutralizes formulas and marks untracked sign-up dates', () => {
  const totals = { paid_bookings: 3, cancelled_bookings: 1, payments: '9.00', refunds: '1.25', revenue: '7.75',
    points_redeemed: 100, building_share: '7.00', tumble_commission: '0.75' }
  const { csv, filename } = buildingsCsv({
    period: { start_date: '2026-12-06', end_date: '2026-12-12' },
    points_outstanding: 225,
    totals: { ...totals, manager_count: 2, resident_count: 3, active_residents: 3 },
    buildings: [{
      name: '=HYPERLINK("x")', address: '1 "Main" St', created_at: null, machine_count: 4, manager_count: 1,
      resident_count: 2, active_residents: 2, last_paid_at: '2026-12-11T09:00:00Z', totals,
    }],
  }, '2026-12-12')
  assert.equal(filename, 'tumble-developer-report-2026-12-12.csv')
  const lines = csv.split('\r\n')
  assert.equal(lines[4], '"Tumble Points outstanding","225"')
  assert.equal(lines[7], '"\'=HYPERLINK(""x"")","1 ""Main"" St","Before tracking","4","1","2","2","3","1",'
    + '"9.00","1.25","7.75","100","7.00","0.75","2026-12-11"')
  assert.match(lines[8], /^"All buildings"/)
})
