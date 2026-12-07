import { useEffect, useState } from 'react'
import { getManagerReport } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import ManagerLayout from './ManagerLayout'
import { useUser } from './UserContext'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const chartMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
})
const compactMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1,
})
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

function utcDay(day) {
  return new Date(day + 'T00:00:00Z')
}

function formatPeriod({ start_date, end_date }) {
  return date.formatRange(utcDay(start_date), utcDay(end_date)) + ' (UTC)'
}

function csvCell(value) {
  const text = String(value)
  // Neutralize spreadsheet formulas in text fields such as a building name.
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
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

function WeeklyReport() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [requestVersion, setRequestVersion] = useState(0)

  useEffect(() => {
    let active = true
    let request = 0

    async function refresh() {
      const id = ++request
      try {
        const result = await getManagerReport()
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
  }, [requestVersion])

  const machineBookings = (report?.machine_bookings ?? []).map((machine) => {
    const dryer = machine.machine_type === 'dryer'
    return {
      id: machine.machine_id,
      label: (dryer ? 'D' : 'W') + machine.machine_id,
      name: (dryer ? 'Dryer ' : 'Washer ') + machine.machine_id,
      value: machine.count,
    }
  })
  const dailyRevenue = (report?.daily_revenue ?? []).map((day) => ({
    id: day.date,
    label: weekday.format(utcDay(day.date)),
    name: date.format(utcDay(day.date)),
    value: Number(day.net_revenue),
    amount: day.net_revenue,
  }))
  const totalBookings = report?.total_bookings ?? 0
  const netRevenue = Number(report?.net_revenue ?? 0)
  const averageBooking = totalBookings ? Math.round(Math.round(netRevenue * 100) / totalBookings) / 100 : 0
  const busiestMachine = machineBookings.reduce(
    (busiest, machine) => machine.value > (busiest?.value ?? 0) ? machine : busiest,
    null
  )

  function handleExport() {
    if (!report || error) return

    const rows = [
      ['Tumble weekly payment report'],
      ['Building', report.building_name],
      ['Period start (UTC)', report.period.start_date],
      ['Period end (UTC)', report.period.end_date],
      [],
      ['Paid bookings', totalBookings],
      ['Net revenue (USD)', report.net_revenue],
      ['Average per paid booking (USD)', averageBooking.toFixed(2)],
      [],
      ['Machine', 'Paid bookings'],
      ...machineBookings.map((machine) => [machine.name, machine.value]),
      [],
      ['Payment date (UTC)', 'Net revenue (USD)'],
      ...dailyRevenue.map((day) => [day.id, day.amount]),
    ]

    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'tumble-weekly-report.csv'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <ManagerLayout section="Reports">
      <div className="manager-reports-heading">
        <section className="manager-page-heading">
          <h1>Reports</h1>
          {report && <p>{report.building_name} · Weekly paid activity</p>}
        </section>

        {report && (
          <div className="manager-report-actions">
            <button
              type="button"
              className="manager-primary-button report-export-button"
              onClick={handleExport}
              disabled={Boolean(error)}
            >
              Export report
            </button>
            <span className="report-period">{formatPeriod(report.period)}</span>
          </div>
        )}
      </div>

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

      {report && (
        <>
          <section className="report-metrics" aria-label="Weekly payment summary">
            <article className="report-metric-card">
              <h2>Paid bookings</h2>
              <strong>{totalBookings}</strong>
              <p>Payments received during this period</p>
            </article>

            <article className="report-metric-card">
              <h2>Net revenue</h2>
              <strong>{money.format(netRevenue)}</strong>
              <p>Building share of paid bookings</p>
            </article>

            <article className="report-metric-card">
              <h2>Average per paid booking</h2>
              <strong>{money.format(averageBooking)}</strong>
              <p>Net revenue ÷ paid bookings</p>
            </article>
          </section>

          <section className="report-charts" aria-label="Weekly charts">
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
                <h2>Net revenue by day</h2>
                <p>{money.format(netRevenue)} total · Payment dates in UTC</p>
              </div>

              <ReportBarChart data={dailyRevenue} label="Net revenue by payment date chart" currency />
            </article>
          </section>
        </>
      )}
    </ManagerLayout>
  )
}

function Reports() {
  const { user } = useUser()
  return <WeeklyReport key={user?.building_id} />
}

export default Reports
