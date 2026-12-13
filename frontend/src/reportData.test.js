import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportCsv, reportFilters } from './reportData.js'

test('overview links keep the active building and an inclusive UTC period', () => {
  for (const [query, days] of [['', 7], ['?days=30', 30], ['?days=90', 90], ['?days=999&building_id=all', 7]]) {
    const { buildingId, startDate, endDate } = reportFilters(21, query)
    assert.equal(buildingId, 21)
    assert.equal(Date.parse(endDate) - Date.parse(startDate), (days - 1) * 86_400_000)
  }
})

const totals = {
  paid_bookings: 1, cancelled_bookings: 1, booked_minutes: 45,
  payments: '5.03', refunds: '2.50', revenue: '2.53', tumble_commission: '0.51', building_share: '2.02',
  gross_booking_value: '5.53', points_redeemed: 50, points_returned: 0,
}
const report = {
  building_id: 21,
  period: { start_date: '2026-12-12', end_date: '2026-12-12' },
  commission_rate: '0.20',
  buildings: [{
    name: '+North, "A"',
    totals,
    machines: [{ machine_id: 5, machine_type: 'dryer', ...totals }],
  }],
  totals,
  daily: [{ date: '2026-12-12', ...totals }],
}

test('CSV keeps refunds and rounded shares for each machine, building and UTC payment day', () => {
  const { csv, filename } = reportCsv(report, '2026-12-11')
  assert.equal(filename, 'tumble-report-north-a-2026-12-11.csv')
  assert.match(csv, /"Period start \(UTC\)","2026-12-12"/)
  assert.match(csv, /"'+\+North, ""A""","Dryer 5"/)
  const figures = '"1","1","45","5.53","5.03","2.50","50","0","2.53","0.51","2.02"'
  for (const label of ['Dryer 5', 'Building total', 'Total', '2026-12-12']) {
    assert.ok(csv.includes('"' + label + '",' + figures))
  }
})

test('all-building CSV uses the aggregate label even with one accessible building', () => {
  const { csv, filename } = reportCsv({ ...report, building_id: null }, '2026-12-11')
  assert.equal(filename, 'tumble-report-all-buildings-2026-12-11.csv')
  assert.match(csv, /"Buildings","All buildings"/)
})
