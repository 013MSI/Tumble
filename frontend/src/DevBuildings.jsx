import { useState } from 'react'
import { getDeveloperOverview } from './api'
import { localDate, money } from './cart'
import { buildingSorts, buildingsCsv, periodQuery, visibleBuildings } from './devData'
import DevLayout from './DevLayout'
import { formatDay, useDevPeriod } from './devFormat'
import { LoadError, PeriodFilters } from './DevParts'
import ManagerIcon from './ManagerIcon'
import { downloadCsv } from './reportData'
import { useLiveData } from './useLiveData'

function BuildingsTable({ report, period }) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('net')
  const rows = visibleBuildings(report.buildings, { search, sort })

  return (
    <section className="report-panel report-breakdown dev-buildings" aria-labelledby="dev-buildings-title">
      <header>
        <h2 id="dev-buildings-title">
          {rows.length === report.buildings.length
            ? `${report.buildings.length} buildings`
            : `${rows.length} of ${report.buildings.length} buildings`}
        </h2>
        <div className="dev-table-tools">
          <div className="manager-field">
            <label htmlFor="dev-search">Search</label>
            <input id="dev-search" type="search" value={search} placeholder="Name, address"
              onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="manager-field">
            <label htmlFor="dev-sort">Sort by</label>
            <select id="dev-sort" value={sort} onChange={(event) => setSort(event.target.value)}>
              {Object.entries(buildingSorts).map(([key, option]) => (
                <option key={key} value={key}>{option.label}</option>
              ))}
            </select>
          </div>
        </div>
      </header>
      {rows.length ? (
        <table aria-labelledby="dev-buildings-title">
          <thead>
            <tr>
              <th scope="col">Building</th>
              <th scope="col">Joined</th>
              <th scope="col">Active residents</th>
              <th scope="col">Paid bookings</th>
              <th scope="col">Revenue</th>
              <th scope="col">Your net</th>
              <th scope="col">Last payment</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((building) => (
              <tr key={building.building_id}>
                <th scope="row">
                  <a href={'/dev/building' + periodQuery(period, { id: building.building_id })}>
                    {building.name} <ManagerIcon name="chevron-right" size={16} />
                  </a>
                  <small>{building.address}</small>
                </th>
                <td data-label="Joined">{formatDay(building.created_at, 'Before tracking')}</td>
                <td data-label="Active residents">{building.active_residents} / {building.resident_count}</td>
                <td data-label="Paid bookings">{building.totals.paid_bookings}</td>
                <td data-label="Revenue">{money.format(building.totals.revenue)}</td>
                <td data-label="Your net" data-negative={Number(building.totals.tumble_commission) < 0 || undefined}>
                  {money.format(building.totals.tumble_commission)}
                </td>
                <td data-label="Last payment">{formatDay(building.last_paid_at, 'Never')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="report-empty dev-no-match">
          {report.buildings.length ? `No buildings match “${search.trim()}”.` : 'No buildings have signed up yet.'}
        </p>
      )}
    </section>
  )
}

function DevBuildings() {
  const [period, setPeriod] = useDevPeriod()
  const { data: report, error, refresh } = useLiveData(getDeveloperOverview, period)

  const actions = (
    <button type="button" className="manager-primary-button" disabled={!report || Boolean(error)}
      onClick={() => downloadCsv(buildingsCsv(report, localDate(new Date())))}>
      <ManagerIcon name="download" size={18} /> Export CSV
    </button>
  )

  return (
    <DevLayout section="Buildings" query={periodQuery(period)} actions={actions}>
      <PeriodFilters period={period} onChange={setPeriod} />
      {error && <LoadError error={error.message} hasData={Boolean(report)} onRetry={refresh} />}
      {!report && !error && <p role="status">Loading buildings…</p>}
      {report && <BuildingsTable report={report} period={period} />}
    </DevLayout>
  )
}

export default DevBuildings
