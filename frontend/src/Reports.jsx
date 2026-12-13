import { useState } from 'react'
import { getManagerReport } from './api'
import { useManagerBuildings } from './useManagerBuildings'
import { useLiveData } from './useLiveData'
import { machineLabel, money } from './cart'
import DailyShareChart from './DailyShareChart'
import { reportPeriod } from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerLayout from './ManagerLayout'
import { exportReport, periods, reportFilters } from './reportData'
import { useUser } from './UserContext'
import './Reports.css'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

function utcDay(day) {
  return new Date(day + 'T00:00:00Z')
}

function ReportFilters({ buildings, filters, onChange }) {
  const { buildingId, startDate, endDate } = filters

  function changeDate(field, value) {
    // Browser date fields can emit extended years while editing. Reports use YYYY-MM-DD.
    if (value.length === 10) onChange({ ...filters, [field]: value })
  }

  return (
    <form className="report-filters" aria-label="Report filters" onSubmit={(event) => event.preventDefault()}>
      <div className="manager-field">
        <label htmlFor="report-building">Building</label>
        <select
          id="report-building"
          value={buildingId}
          onChange={(event) => onChange({ ...filters, buildingId: event.target.value })}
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
          max={endDate}
          onChange={(event) => changeDate('startDate', event.target.value)}
        />
      </div>
      <div className="manager-field">
        <label htmlFor="report-end">To</label>
        <input
          id="report-end"
          type="date"
          value={endDate}
          min={startDate}
          onChange={(event) => changeDate('endDate', event.target.value)}
        />
      </div>
      <div className="report-presets" role="group" aria-label="Quick date ranges">
        {periods.map((days) => {
          const period = reportPeriod(days, endDate)
          return (
            <button
              key={days}
              type="button"
              aria-pressed={period.startDate === startDate}
              onClick={() => onChange({ ...period, buildingId })}
            >
              {days} days
            </button>
          )
        })}
      </div>
    </form>
  )
}

function ReportSummary({ totals, commission }) {
  return (
    <section className="report-summary" aria-label="Report summary">
      <article>
        <h2>Building share</h2>
        <strong>{money.format(totals.building_share)}</strong>
        <p>{100 - commission}% of retained booking value</p>
        <p>{money.format(totals.gross_booking_value)} gross booking value</p>
      </article>
      <article>
        <h2>Net revenue</h2>
        <strong>{money.format(totals.revenue)}</strong>
        <p>{money.format(totals.payments)} card cash before refunds</p>
      </article>
      <article>
        <h2>Refunds</h2>
        <strong>{money.format(totals.refunds)}</strong>
        <p>{totals.cancelled_bookings} cancelled {totals.cancelled_bookings === 1 ? 'booking' : 'bookings'}</p>
        <p>
          {totals.points_redeemed.toLocaleString()} Tumble Points redeemed
          · {totals.points_returned.toLocaleString()} returned
        </p>
      </article>
      <article>
        <h2>Paid bookings</h2>
        <strong>{totals.paid_bookings}</strong>
        <p>{totals.booked_minutes} minutes booked</p>
      </article>
    </section>
  )
}

function MachineBookings({ machines }) {
  const ranked = [...machines].sort((a, b) => b.paid_bookings - a.paid_bookings)
  const maximum = ranked[0]?.paid_bookings
  return (
    <article className="report-panel">
      <h2>Paid bookings per machine</h2>
      {maximum ? (
        <div className="report-ranking" role="region" aria-label="Paid bookings by machine" tabIndex={0}>
          {ranked.map((machine) => (
            <div key={machine.machine_id}>
              <span>{machineLabel(machine)}{machine.buildingName && <small>{machine.buildingName}</small>}</span>
              <div className="report-track">
                <span style={{ width: (machine.paid_bookings / maximum * 100) + '%' }} />
              </div>
              <strong>{machine.paid_bookings}</strong>
            </div>
          ))}
        </div>
      ) : <p className="report-empty">No paid bookings in this period.</p>}
    </article>
  )
}

function MachineBreakdown({ machines, totals, commission }) {
  const columns = [
    ['Paid bookings', 'paid_bookings'],
    ['Minutes', 'booked_minutes'],
    ['Gross value', 'gross_booking_value', money],
    ['Points redeemed', 'points_redeemed'],
    ['Points returned', 'points_returned'],
    ['Refunds', 'refunds', money],
    ['Net revenue', 'revenue', money],
    ['Tumble net after rewards', 'tumble_commission', money],
    [`Building ${100 - commission}%`, 'building_share', money],
  ]

  function cells(row) {
    return columns.map(([label, field, formatter]) => (
      <td key={field} data-label={label}>{formatter ? formatter.format(row[field]) : row[field]}</td>
    ))
  }

  return (
    <section className="report-panel report-breakdown" aria-labelledby="report-machine-title">
      <header>
        <h2 id="report-machine-title">Revenue by machine</h2>
        <p>Tumble net after funding rewards · {money.format(totals.tumble_commission)}</p>
      </header>
      <table aria-labelledby="report-machine-title">
        <thead>
          <tr>
            <th scope="col">Machine</th>
            {columns.map(([label, field]) => <th scope="col" key={field}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {machines.map((machine) => (
            <tr key={machine.machine_id}>
              <th scope="row">
                {machineLabel(machine)}
                {machine.buildingName && <small>{machine.buildingName}</small>}
              </th>
              {cells(machine)}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {cells(totals)}
          </tr>
        </tfoot>
      </table>
    </section>
  )
}

function ReportResults({ report }) {
  const { buildings, daily, period, totals } = report
  const commission = Math.round(Number(report.commission_rate) * 100)
  const machines = buildings.flatMap((building) =>
    building.machines.map((machine) => ({
      ...machine,
      buildingName: buildings.length > 1 ? building.name : null,
    }))
  )

  if (!machines.length) {
    return (
      <section className="report-panel">
        <h2>No machines to report on</h2>
        <p>Reports will appear here once you add a machine.</p>
        <a href={buildings.length ? '/manager/machines' : '/manager/buildings'}>
          {buildings.length ? 'Manage machines' : 'Manage buildings'}
        </a>
      </section>
    )
  }

  return (
    <>
      <ReportSummary totals={totals} commission={commission} />
      <section className="report-charts" aria-label="Report charts">
        <article className="report-panel">
          <h2>Building share by day</h2>
          <p>{date.formatRange(utcDay(period.start_date), utcDay(period.end_date))} · Payment dates in UTC</p>
          <DailyShareChart daily={daily} />
        </article>
        <MachineBookings machines={machines} />
      </section>
      <MachineBreakdown machines={machines} totals={totals} commission={commission} />
    </>
  )
}

function Reports() {
  const { user } = useUser()
  const [filters, setFilters] = useState(() => reportFilters(user.building_id, window.location.search))
  const { buildings, error: buildingError, refresh: refreshBuildings } = useManagerBuildings()
  const options = buildings ?? [{ building_id: user.building_id, name: user.building_name }]
  const { data: report, error: reportError, refresh } = useLiveData(getManagerReport, filters)
  const error = reportError?.message

  const actions = (
    <button
      type="button"
      className="manager-primary-button"
      onClick={() => exportReport(report)}
      disabled={!report || Boolean(error)}
    >
      <ManagerIcon name="download" size={18} /> Export report
    </button>
  )

  return (
    <ManagerLayout section="Reports" actions={actions}>
      <div className="report-content">
        <ReportFilters buildings={options} filters={filters} onChange={setFilters} />
        {(buildingError || error) && (
          <div className="report-error">
            <p role="alert">
              {error || buildingError}
              {error && report && ' · Showing the last successful report.'}
            </p>
            <button
              type="button"
              className="manager-secondary-button"
              onClick={() => {
                if (buildingError) refreshBuildings()
                refresh()
              }}
            >
              Refresh report
            </button>
          </div>
        )}
        {!report && !error && <p role="status">Loading report…</p>}
        {report && <ReportResults report={report} />}
      </div>
    </ManagerLayout>
  )
}

export default Reports
