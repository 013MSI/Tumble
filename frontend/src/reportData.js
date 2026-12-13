import { localDate, machineLabel } from './cart.js'
import { reportPeriod } from './managerData.js'

export const periods = [7, 30, 90]

export function reportFilters(buildingId, query) {
  const days = Number(new URLSearchParams(query).get('days'))
  return {
    buildingId: buildingId ?? 'all',
    ...reportPeriod(periods.includes(days) ? days : 7),
  }
}

export function csvCell(value) {
  const text = String(value)
  // Neutralize spreadsheet formulas in text fields such as a building name.
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function downloadCsv({ csv, filename }) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function fileSlug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
}

export function reportCsv(report, exportDate) {
  const buildingLabel = report.building_id === null
    ? 'All buildings'
    : report.buildings[0]?.name ?? ''
  const percent = Math.round(Number(report.commission_rate) * 100)
  const moneyColumns = ['Gross booking value (USD)', 'Card cash collected (USD)', 'Cash refunded (USD)',
    'Points redeemed', 'Points returned', 'Revenue (USD)',
    'Tumble net after rewards (USD)', `Building share ${100 - percent}% gross (USD)`]
  const moneyValues = (row) => [row.gross_booking_value, row.payments, row.refunds,
    row.points_redeemed, row.points_returned, row.revenue, row.tumble_commission, row.building_share]

  const rows = [
    ['Tumble usage and revenue report'],
    ['Export date', exportDate],
    ['Buildings', buildingLabel],
    ['Period start (UTC)', report.period.start_date],
    ['Period end (UTC)', report.period.end_date],
    [],
    ['Building', 'Machine', 'Paid bookings', 'Cancelled bookings', 'Minutes booked', ...moneyColumns],
    ...report.buildings.flatMap((building) => [
      ...building.machines.map((machine) => [
        building.name, machineLabel(machine), machine.paid_bookings, machine.cancelled_bookings,
        machine.booked_minutes, ...moneyValues(machine),
      ]),
      [building.name, 'Building total', building.totals.paid_bookings, building.totals.cancelled_bookings,
        building.totals.booked_minutes, ...moneyValues(building.totals)],
    ]),
    ['All selected buildings', 'Total', report.totals.paid_bookings, report.totals.cancelled_bookings,
      report.totals.booked_minutes, ...moneyValues(report.totals)],
    [],
    ['Payment date (UTC)', 'Paid bookings', 'Cancelled bookings', 'Minutes booked', ...moneyColumns],
    ...report.daily.map((day) => [
      day.date, day.paid_bookings, day.cancelled_bookings, day.booked_minutes, ...moneyValues(day),
    ]),
  ]

  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
  const filename = ['tumble-report', fileSlug(buildingLabel), exportDate].filter(Boolean).join('-') + '.csv'
  return { csv, filename }
}

export function exportReport(report) {
  // Use the manager's local date for the download and UTC dates for payments.
  downloadCsv(reportCsv(report, localDate(new Date())))
}
