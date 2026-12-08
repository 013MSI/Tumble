import { useEffect, useState } from 'react'
import { getManagerBuildings, getManagerReport } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import ManagerLayout from './ManagerLayout'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const chartMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
})
const compactMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
})
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function utcDay(day) {
  return new Date(day + 'T00:00:00Z')
}

function isoDay(value) {
  return value.toISOString().slice(0, 10)
}

function addDays(day, count) {
  const next = utcDay(day)
  next.setUTCDate(next.getUTCDate() + count)
  return isoDay(next)
}

function formatPeriod({ start_date, end_date }) {
  return date.formatRange(utcDay(start_date), utcDay(end_date)) + ' (UTC)'
}

function machineName(machine) {
  return (machine.machine_type === 'dryer' ? 'Dryer ' : 'Washer ') + machine.machine_id
}

function csvCell(value) {
  const text = String(value)
  // Neutralize spreadsheet formulas in text fields such as a building name.
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

function fileSlug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
}

function ReportBarChart({ data, label, currency = false }) {
  const maximum = data.reduce((largest, item) => Math.max(largest, item.value), 0)
  const interval = Math.max(1, Math.ceil(maximum / 4))
  const ticks = [4, 3, 2, 1, 0].map((step) => interval * step)
  const minWidth = 52 + data.length * (currency ? 62 : 36)

  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      style={{ maxWidth: '100%', overflowX: 'auto' }}
    >
      <div className="report-chart-graph" style={{ minWidth }}>
        <div className="report-chart-y-axis" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick}>{currency ? compactMoney.format(tick) : tick}</span>
          ))}
        </div>

        <div className="report-chart-plot">
          <div className="report-chart-gridlines" aria-hidden="true">
            {ticks.map((tick) => (
              <div className="report-chart-gridline" key={tick} />
            ))}
          </div>

          <div className="report-chart-columns">
            {data.map((item) => {
              const percentage = (item.value / ticks[0]) * 100
              const description = item.name + ': ' + (currency ? money.format(item.value) : item.value)

              return (
                <div className="report-chart-column" key={item.id} role="img" aria-label={description}>
                  <span className="report-chart-value" style={{ bottom: 'calc(' + percentage + '% + 9px)' }}>
                    {currency ? chartMoney.format(item.value) : item.value}
                  </span>
                  <div className="report-chart-bar" style={{ height: percentage + '%' }} title={description} />
                  <span className="report-chart-x-label">{item.label}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function localDay(value) {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, '0'),
    String(value.getDate()).padStart(2, '0'),
  ].join('-')
}

function exportReport(report) {
  // The day the manager exports, in their own time zone.
  const exportDate = localDay(new Date())
  const buildingLabel = report.building_id === null
    ? 'All buildings'
    : report.buildings[0]?.name ?? ''
  const percent = Math.round(Number(report.commission_rate) * 100)
  const moneyColumns = ['Payments (USD)', 'Refunds (USD)', 'Revenue (USD)',
    `Tumble commission ${percent}% (USD)`, `Building share ${100 - percent}% (USD)`]
  const moneyValues = (row) => [row.payments, row.refunds, row.revenue, row.tumble_commission, row.building_share]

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
        building.name, machineName(machine), machine.paid_bookings, machine.cancelled_bookings,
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
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = ['tumble-report', fileSlug(buildingLabel), exportDate].filter(Boolean).join('-') + '.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Reports() {
  const [filters, setFilters] = useState({ startDate: '', endDate: '', buildingId: 'all' })
  const [buildings, setBuildings] = useState([])
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [requestVersion, setRequestVersion] = useState(0)

  useEffect(() => {
    let active = true
    getManagerBuildings()
      .then((list) => { if (active) setBuildings(list) })
      .catch(() => { /* The report still loads; the selector just offers All buildings. */ })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    let request = 0

    async function refresh() {
      const id = ++request
      try {
        const result = await getManagerReport(filters)
        if (active && id === request) {
          setReport(result)
          setError('')
        }
      } catch (failure) {
        if (!active || id !== request) return
        if (failure.status === 401 || failure.status === 403) setReport(null)
        setError(failure.message)
      }
    }

    void refresh()
    const unsubscribe = subscribeToBookingUpdates(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [filters, requestVersion])

  // Show the server's default period in the date fields until the manager picks dates.
  const startDate = filters.startDate || report?.period.start_date || ''
  const endDate = filters.endDate || report?.period.end_date || ''

  function changeFilter(field, value) {
    setFilters((current) => ({
      startDate: current.startDate || startDate,
      endDate: current.endDate || endDate,
      buildingId: current.buildingId,
      [field]: value,
    }))
  }

  function choosePreset(days) {
    const end = report?.period.end_date ?? isoDay(new Date())
    setFilters((current) => ({ ...current, startDate: addDays(end, -(days - 1)), endDate: end }))
  }

  const percent = report ? Math.round(Number(report.commission_rate) * 100) : 20
  const allMachines = (report?.buildings ?? []).flatMap((building) =>
    building.machines.map((machine) => ({ ...machine, buildingName: building.name }))
  )
  const manyBuildings = (report?.buildings.length ?? 0) > 1
  const machineBookings = allMachines.map((machine) => ({
    id: machine.machine_id,
    label: (machine.machine_type === 'dryer' ? 'D' : 'W') + machine.machine_id,
    name: machineName(machine) + (manyBuildings ? ' (' + machine.buildingName + ')' : ''),
    value: machine.paid_bookings,
  }))
  const longPeriod = (report?.daily.length ?? 0) > 7
  const dailyShare = (report?.daily ?? []).map((day) => ({
    id: day.date,
    label: (longPeriod ? shortDay : weekday).format(utcDay(day.date)),
    name: date.format(utcDay(day.date)),
    value: Number(day.building_share),
  }))
  const totals = report?.totals
  const busiestMachine = machineBookings.reduce(
    (busiest, machine) => machine.value > (busiest?.value ?? 0) ? machine : busiest,
    null
  )
  const scopeLabel = report
    ? (report.building_id === null
        ? (report.buildings.length === 1 ? report.buildings[0].name : 'All buildings')
        : report.buildings[0]?.name)
    : ''

  return (
    <ManagerLayout section="Reports">
      <div className="manager-reports-heading">
        <section className="manager-page-heading">
          <h1>Reports</h1>
          {report && <p>{scopeLabel} · Usage and revenue</p>}
        </section>

        {report && (
          <div className="manager-report-actions">
            <button
              type="button"
              className="manager-primary-button report-export-button"
              onClick={() => exportReport(report)}
              disabled={Boolean(error)}
            >
              Export report
            </button>
            <span className="report-period">{formatPeriod(report.period)}</span>
          </div>
        )}
      </div>

      <form className="report-filters" aria-label="Report filters" onSubmit={(event) => event.preventDefault()}>
        <div className="manager-field">
          <label htmlFor="report-building">Building</label>
          <select
            id="report-building"
            value={filters.buildingId}
            onChange={(event) => setFilters((current) => ({ ...current, buildingId: event.target.value }))}
          >
            <option value="all">All buildings</option>
            {buildings.map((building) => (
              <option key={building.building_id} value={building.building_id}>{building.name}</option>
            ))}
          </select>
        </div>
        <div className="manager-field">
          <label htmlFor="report-start">From</label>
          <input
            id="report-start"
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(event) => event.target.value && changeFilter('startDate', event.target.value)}
          />
        </div>
        <div className="manager-field">
          <label htmlFor="report-end">To</label>
          <input
            id="report-end"
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(event) => event.target.value && changeFilter('endDate', event.target.value)}
          />
        </div>
        <div className="report-presets" role="group" aria-label="Quick date ranges">
          {[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([days, label]) => (
            <button key={days} type="button" className="manager-secondary-button" onClick={() => choosePreset(days)}>
              {label}
            </button>
          ))}
        </div>
      </form>

      {!report && !error && <p role="status">Loading report…</p>}
      {error && (
        <div className="manager-machine-notice">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="manager-secondary-button"
            onClick={() => setRequestVersion((version) => version + 1)}
          >
            Refresh report
          </button>
        </div>
      )}

      {report && totals && (
        <>
          <section className="report-metrics" aria-label="Report summary">
            <article className="report-metric-card">
              <h2>Paid bookings</h2>
              <strong>{totals.paid_bookings}</strong>
              <p>{totals.booked_minutes} minutes booked · {totals.cancelled_bookings} cancelled</p>
            </article>

            <article className="report-metric-card">
              <h2>Revenue</h2>
              <strong>{money.format(Number(totals.revenue))}</strong>
              <p>{money.format(Number(totals.payments))} paid − {money.format(Number(totals.refunds))} refunded</p>
            </article>

            <article className="report-metric-card">
              <h2>Building share ({100 - percent}%)</h2>
              <strong>{money.format(Number(totals.building_share))}</strong>
              <p>Kept by the building</p>
            </article>

            <article className="report-metric-card">
              <h2>Tumble commission ({percent}%)</h2>
              <strong>{money.format(Number(totals.tumble_commission))}</strong>
              <p>Worked out per machine</p>
            </article>
          </section>

          <section className="report-charts" aria-label="Report charts">
            <article className="report-chart-card">
              <div className="report-chart-heading">
                <h2>Paid bookings per machine</h2>
                {busiestMachine ? (
                  <p>{busiestMachine.name} had the most paid bookings ({busiestMachine.value}).</p>
                ) : <p>No paid bookings in this period.</p>}
              </div>

              {busiestMachine && (
                <ReportBarChart data={machineBookings} label="Paid bookings per machine chart" />
              )}
            </article>

            <article className="report-chart-card">
              <div className="report-chart-heading">
                <h2>Building share by day</h2>
                <p>{money.format(Number(totals.building_share))} total · Payment dates in UTC</p>
              </div>

              <ReportBarChart data={dailyShare} label="Building share by payment date chart" currency />
            </article>
          </section>

          <section className="report-table-card" aria-labelledby="report-machine-table-title">
            <h2 id="report-machine-table-title">Revenue by machine</h2>
            <div className="manager-machine-table-scroll">
              <table className="manager-machine-table report-machine-table">
                <thead>
                  <tr>
                    <th scope="col">Machine</th>
                    {manyBuildings && <th scope="col">Building</th>}
                    <th scope="col">Paid bookings</th>
                    <th scope="col">Minutes</th>
                    <th scope="col">Revenue</th>
                    <th scope="col">Tumble {percent}%</th>
                    <th scope="col">Building {100 - percent}%</th>
                  </tr>
                </thead>
                <tbody>
                  {allMachines.map((machine) => (
                    <tr key={machine.machine_id}>
                      <th scope="row" className="manager-machine-name">{machineName(machine)}</th>
                      {manyBuildings && <td>{machine.buildingName}</td>}
                      <td>{machine.paid_bookings}</td>
                      <td>{machine.booked_minutes}</td>
                      <td>{money.format(Number(machine.revenue))}</td>
                      <td>{money.format(Number(machine.tumble_commission))}</td>
                      <td>{money.format(Number(machine.building_share))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    {manyBuildings && <td />}
                    <td>{totals.paid_bookings}</td>
                    <td>{totals.booked_minutes}</td>
                    <td>{money.format(Number(totals.revenue))}</td>
                    <td>{money.format(Number(totals.tumble_commission))}</td>
                    <td>{money.format(Number(totals.building_share))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </>
      )}
    </ManagerLayout>
  )
}

export default Reports
