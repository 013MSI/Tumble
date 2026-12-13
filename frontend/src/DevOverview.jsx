import { getDeveloperOverview } from './api'
import { money } from './cart'
import { periodQuery, pointsFunded, visibleBuildings } from './devData'
import DevLayout from './DevLayout'
import { plural, shortDate, useDevPeriod, utcDay } from './devFormat'
import { Change, GrowthChart, LoadError, NetChart, PeriodFilters } from './DevParts'
import ManagerIcon from './ManagerIcon'
import { useLiveData } from './useLiveData'

function Summary({ report }) {
  const { totals, previous_totals: previous } = report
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
        <p>{money.format(totals.refunds)} refunded · {money.format(totals.building_share)} to buildings</p>
      </article>
      <article>
        <h2>Buildings</h2>
        <strong>{totals.active_buildings}<small> / {totals.building_count}</small></strong>
        <p>active with a paid booking</p>
        <p>{plural(totals.manager_count, 'manager')}</p>
      </article>
      <article>
        <h2>Residents</h2>
        <strong>{totals.active_residents.toLocaleString()}<small> / {totals.resident_count.toLocaleString()}</small></strong>
        <p>booked and paid in this period</p>
      </article>
      <article>
        <h2>Points outstanding</h2>
        <strong>{report.points_outstanding.toLocaleString()}</strong>
        <p>Up to {money.format(report.points_outstanding / 100)} in future discounts you fund</p>
      </article>
    </section>
  )
}

function TopBuildings({ buildings, query }) {
  const top = visibleBuildings(buildings, { sort: 'net' }).slice(0, 5)
  return (
    <article className="report-panel dev-top">
      <h2>Top buildings</h2>
      <p>By your net in this period</p>
      {top.length ? (
        <ol>
          {top.map((building) => (
            <li key={building.building_id}>
              <a href={'/dev/building' + periodQuery(query, { id: building.building_id })}>
                <span>{building.name}<small>{plural(building.active_residents, 'active resident')}</small></span>
                <strong>{money.format(building.totals.tumble_commission)}</strong>
                <ManagerIcon name="chevron-right" size={18} />
              </a>
            </li>
          ))}
        </ol>
      ) : <p className="report-empty">No buildings yet.</p>}
      <a href={'/dev/buildings' + periodQuery(query)} className="dev-panel-link">All buildings</a>
    </article>
  )
}

function DevOverview() {
  const [period, setPeriod] = useDevPeriod()
  const { data: report, error, refresh } = useLiveData(getDeveloperOverview, period)
  const { period: shown } = report ?? {}

  return (
    <DevLayout section="Overview" query={periodQuery(period)}>
      <PeriodFilters period={period} onChange={setPeriod} />
      {error && <LoadError error={error.message} hasData={Boolean(report)} onRetry={refresh} />}
      {!report && !error && <p role="status">Loading the dashboard…</p>}
      {report && (
        <>
          <Summary report={report} />
          <section className="report-charts" aria-label="Revenue charts">
            <article className="report-panel">
              <h2>Your net over time</h2>
              <p>{shortDate.formatRange(utcDay(shown.start_date), utcDay(shown.end_date))} · Payment dates in UTC</p>
              <NetChart daily={report.daily} />
            </article>
            <TopBuildings buildings={report.buildings} query={period} />
          </section>
          <GrowthChart growth={report.growth} />
        </>
      )}
    </DevLayout>
  )
}

export default DevOverview
