import { csvCell } from './reportData.js'
import { reportPeriod } from './managerData.js'

// Developer dashboard helpers. Dates are UTC payment dates, like the manager report.
export const devPeriods = [7, 30, 90, 365]
const MAX_DAYS = 366
const DAY_MS = 86_400_000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function validDate(value) {
  return ISO_DATE.test(value ?? '') && new Date(value + 'T00:00:00Z').toISOString().startsWith(value)
}

export function periodDays({ startDate, endDate }) {
  return Math.round((Date.parse(endDate) - Date.parse(startDate)) / DAY_MS) + 1
}

// The period lives in the URL (?start=&end=) so links and reloads keep it.
export function devFilters(query, today) {
  const params = new URLSearchParams(query)
  const startDate = params.get('start')
  const endDate = params.get('end')
  if (validDate(startDate) && validDate(endDate) && startDate <= endDate) {
    const period = { startDate, endDate }
    if (periodDays(period) <= MAX_DAYS) return period
  }
  return reportPeriod(7, today)
}

export function periodQuery({ startDate, endDate }, extra = {}) {
  return '?' + new URLSearchParams({ ...extra, start: startDate, end: endDate })
}

function cents(value) {
  return Math.round(Number(value) * 100)
}

// Daily bars for up to 31 days, otherwise 7-day bars counted back from the last day, so the
// latest week is always whole and any partial week comes first.
export function chartBuckets(daily) {
  const size = daily.length > 31 ? 7 : 1
  const buckets = []
  for (let end = daily.length; end > 0; end -= size) {
    const days = daily.slice(Math.max(0, end - size), end)
    buckets.push({
      start: days[0].date,
      end: days.at(-1).date,
      net: days.reduce((sum, day) => sum + cents(day.tumble_commission), 0) / 100,
      revenue: days.reduce((sum, day) => sum + cents(day.revenue), 0) / 100,
      bookings: days.reduce((sum, day) => sum + day.paid_bookings, 0),
    })
  }
  return { unit: size === 1 ? 'day' : 'week', buckets: buckets.reverse() }
}

// Dollars of Tumble Points kept by residents (redeemed minus returned on refunds). Tumble pays for these.
export function pointsFunded(totals) {
  return (totals.points_redeemed - totals.points_returned) / 100
}

// Change against the previous period of the same length.
export function periodChange(current, previous) {
  const now = cents(current)
  const before = cents(previous)
  const delta = (now - before) / 100
  return {
    delta,
    percent: before > 0 ? Math.round((now - before) / before * 100) : null,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
  }
}

export const buildingSorts = {
  net: { label: 'Your net', value: (row) => cents(row.totals.tumble_commission), descending: true },
  revenue: { label: 'Revenue', value: (row) => cents(row.totals.revenue), descending: true },
  active: { label: 'Active residents', value: (row) => row.active_residents, descending: true },
  residents: { label: 'Residents', value: (row) => row.resident_count, descending: true },
  recent: { label: 'Last payment', value: (row) => row.last_paid_at ?? '', descending: true },
  joined: { label: 'Newest', value: (row) => row.created_at ?? '', descending: true },
  name: { label: 'Name', value: (row) => row.name.toLowerCase(), descending: false },
}

export function visibleBuildings(rows, { search = '', sort = 'net' } = {}) {
  const text = search.trim().toLowerCase()
  const order = buildingSorts[sort] ?? buildingSorts.net
  return rows
    .filter((row) => !text || row.name.toLowerCase().includes(text) || row.address.toLowerCase().includes(text))
    .map((row, index) => ({ row, index, key: order.value(row) }))
    .sort((a, b) => {
      if (a.key === b.key) return a.index - b.index
      const ascending = a.key < b.key ? -1 : 1
      return order.descending ? -ascending : ascending
    })
    .map(({ row }) => row)
}

export function buildingsCsv(report, exportDate) {
  const header = ['Building', 'Address', 'Joined (UTC)', 'Machines', 'Managers', 'Residents',
    'Active residents', 'Paid bookings', 'Cancelled bookings', 'Card cash collected (USD)',
    'Cash refunded (USD)', 'Revenue (USD)', 'Points redeemed', 'Building share (USD)',
    'Tumble net after rewards (USD)', 'Last payment (UTC)']
  const values = (totals) => [totals.paid_bookings, totals.cancelled_bookings, totals.payments,
    totals.refunds, totals.revenue, totals.points_redeemed, totals.building_share, totals.tumble_commission]
  const rows = [
    ['Tumble developer report'],
    ['Export date', exportDate],
    ['Period start (UTC)', report.period.start_date],
    ['Period end (UTC)', report.period.end_date],
    ['Tumble Points outstanding', report.points_outstanding],
    [],
    header,
    ...report.buildings.map((building) => [
      building.name, building.address, building.created_at?.slice(0, 10) ?? 'Before tracking',
      building.machine_count, building.manager_count, building.resident_count, building.active_residents,
      ...values(building.totals), building.last_paid_at?.slice(0, 10) ?? '',
    ]),
    ['All buildings', '', '', '', report.totals.manager_count, report.totals.resident_count,
      report.totals.active_residents, ...values(report.totals), ''],
  ]
  return {
    csv: rows.map((row) => row.map(csvCell).join(',')).join('\r\n'),
    filename: `tumble-developer-report-${exportDate}.csv`,
  }
}
