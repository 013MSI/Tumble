import { useMemo, useState } from 'react'
import { getDeveloperBuilding } from './api'
import { machineLabel, money } from './cart'
import { periodQuery, pointsFunded } from './devData'
import DevLayout from './DevLayout'
import { formatDay, plural, shortDate, useDevPeriod, utcDay } from './devFormat'
import { Change, LoadError, NetChart, PeriodFilters } from './DevParts'
import ManagerIcon from './ManagerIcon'
import { useLiveData } from './useLiveData'

const statusLabels = { available: 'Available', maintenance: 'Maintenance', out_of_order: 'Out of order' }

function hourLabel(hour) {
  if (hour === 0 || hour === 24) return '12 AM'
  return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`
}

function BuildingInfo({ report }) {
  const { building, managers } = report
  return (
    <section className="report-panel dev-building-info" aria-label="Building details">
      <dl>
        <div><dt>Address</dt><dd>{building.address}</dd></div>
        <div><dt>Joined</dt><dd>{formatDay(building.created_at, 'Before sign-up dates were recorded')}</dd></div>
        <div><dt>Last payment</dt><dd>{formatDay(building.last_paid_at, 'Never')}</dd></div>
        <div>
          <dt>{managers.length === 1 ? 'Manager' : 'Managers'}</dt>
          <dd>
            {managers.length ? (
              <ul>
                {managers.map((manager) => (
                  <li key={manager.manager_id}>
                    {manager.name} <a href={'mailto:' + manager.email}>{manager.email}</a>
                  </li>
                ))}
              </ul>
            ) : 'None'}
          </dd>
        </div>
      </dl>
    </section>
  )
}

function Summary({ report }) {
  const { building, totals, previous_totals: previous } = report
  const commission = Math.round(Number(report.commission_rate) * 100)
  return (
    <section className="report-summary dev-summary" aria-label="Summary">
      <article>
        <h2>Your net</h2>
        <strong>{money.format(totals.tumble_commission)}</strong>
        <Change current={totals.tumble_commission} previous={previous.tumble_commission} />
        <p>{commission}% commission minus {money.format(pointsFunded(totals))} of Tumble Points</p>
      </article>
      <article>
        <h2>Revenue</h2>
        <strong>{money.format(totals.revenue)}</strong>
        <p>{plural(totals.paid_bookings, 'paid booking')}</p>
        <p>{money.format(totals.building_share)} to the building</p>
      </article>
      <article>
        <h2>Residents</h2>
        <strong>{building.active_residents}<small> / {building.resident_count}</small></strong>
        <p>booked and paid in this period</p>
      </article>
      <article>
        <h2>Points outstanding</h2>
        <strong>{building.points_outstanding.toLocaleString()}</strong>
        <p>Held by this building’s residents</p>
      </article>
    </section>
  )
}

function Machines({ machines, totals }) {
  const columns = [
    ['Paid bookings', 'paid_bookings'],
    ['Cancelled', 'cancelled_bookings'],
    ['Refunds', 'refunds', money],
    ['Revenue', 'revenue', money],
    ['Your net', 'tumble_commission', money],
  ]
  const cells = (row) => columns.map(([label, field, format]) => (
    <td key={field} data-label={label}
      data-negative={(field === 'tumble_commission' && Number(row[field]) < 0) || undefined}>
      {format ? format.format(row[field]) : row[field]}
    </td>
  ))

  return (
    <section className="report-panel report-breakdown" aria-labelledby="dev-machines-title">
      <header><h2 id="dev-machines-title">Machines</h2><p>{plural(machines.length, 'machine')}</p></header>
      {machines.length ? (
        <table aria-labelledby="dev-machines-title">
          <thead>
            <tr>
              <th scope="col">Machine</th>
              <th scope="col">Status</th>
              <th scope="col">Price</th>
              {columns.map(([label, field]) => <th scope="col" key={field}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {machines.map((machine) => (
              <tr key={machine.machine_id}>
                <th scope="row">
                  {machineLabel(machine)}
                  <small>{hourLabel(machine.open_hour)}–{hourLabel(machine.close_hour)} · {machine.duration_min} min</small>
                </th>
                <td data-label="Status" data-machine-status={machine.status}>
                  <span className="dev-status">{statusLabels[machine.status] ?? machine.status}</span>
                </td>
                <td data-label="Price">{money.format(machine.cost)}</td>
                {cells(machine)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td data-label="Status" />
              <td data-label="Price" />
              {cells(totals)}
            </tr>
          </tfoot>
        </table>
      ) : <p className="report-empty dev-no-match">This building hasn’t added any machines yet.</p>}
    </section>
  )
}

function buildingId() {
  const id = new URLSearchParams(window.location.search).get('id') ?? ''
  return /^\d{1,10}$/.test(id) ? Number(id) : null
}

function DevBuilding() {
  const [id] = useState(buildingId)
  const [period, setPeriod] = useDevPeriod()
  const query = useMemo(() => (id === null ? null : { id, ...period }), [id, period])
  const load = useMemo(() => (value) => (value ? getDeveloperBuilding(value) : Promise.reject(
    Object.assign(new Error('This link is missing a building.'), { status: 404 }),
  )), [])
  const { data: report, error, refresh } = useLiveData(load, query)
  const back = (
    <a href={'/dev/buildings' + periodQuery(period)} className="manager-secondary-button">
      <ManagerIcon name="building" size={18} /> All buildings
    </a>
  )

  return (
    <DevLayout section="Buildings" title={report?.building.name ?? 'Building'} query={periodQuery(period)}
      actions={back}>
      <PeriodFilters period={period} onChange={setPeriod} />
      {error && (error.status === 404
        ? <p role="alert" className="report-error">{error.message}</p>
        : <LoadError error={error.message} hasData={Boolean(report)} onRetry={refresh} />)}
      {!report && !error && <p role="status">Loading the building…</p>}
      {report && (
        <>
          <BuildingInfo report={report} />
          <Summary report={report} />
          <article className="report-panel">
            <h2>Your net over time</h2>
            <p>
              {shortDate.formatRange(utcDay(report.period.start_date), utcDay(report.period.end_date))}
              {' '}· Payment dates in UTC
            </p>
            <NetChart daily={report.daily} />
          </article>
          <Machines machines={report.machines} totals={report.totals} />
        </>
      )}
    </DevLayout>
  )
}

export default DevBuilding
