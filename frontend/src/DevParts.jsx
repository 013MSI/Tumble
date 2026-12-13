import { useState } from 'react'
import { money } from './cart'
import { chartBuckets, devPeriods, periodChange } from './devData'
import { plural, shortDate, utcDay } from './devFormat'
import { reportPeriod } from './managerData'

const utc = { timeZone: 'UTC' }
const weekday = new Intl.DateTimeFormat('en-US', { ...utc, weekday: 'short' })
const monthDay = new Intl.DateTimeFormat('en-US', { ...utc, month: 'short', day: 'numeric' })
const monthName = new Intl.DateTimeFormat('en-US', { ...utc, month: 'short' })
const longMonth = new Intl.DateTimeFormat('en-US', { ...utc, month: 'long', year: 'numeric' })
const chartMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
})

export function PeriodFilters({ period, onChange, children }) {
  const { startDate, endDate } = period

  function changeDate(field, value) {
    // Browser date fields can emit extended years while editing. The API takes YYYY-MM-DD.
    if (value.length === 10) onChange({ ...period, [field]: value })
  }

  return (
    <form className="report-filters dev-filters" aria-label="Report period" onSubmit={(event) => event.preventDefault()}>
      {children}
      <div className="manager-field">
        <label htmlFor="dev-start">From</label>
        <input id="dev-start" type="date" value={startDate} max={endDate}
          onChange={(event) => changeDate('startDate', event.target.value)} />
      </div>
      <div className="manager-field">
        <label htmlFor="dev-end">To</label>
        <input id="dev-end" type="date" value={endDate} min={startDate}
          onChange={(event) => changeDate('endDate', event.target.value)} />
      </div>
      <div className="report-presets" role="group" aria-label="Quick date ranges">
        {devPeriods.map((days) => {
          const preset = reportPeriod(days, endDate)
          return (
            <button key={days} type="button" aria-pressed={preset.startDate === startDate}
              onClick={() => onChange(preset)}>
              {days === 365 ? '1 year' : `${days} days`}
            </button>
          )
        })}
      </div>
    </form>
  )
}

export function Change({ current, previous }) {
  const change = periodChange(current, previous)
  if (change.direction === 'flat') return <p className="dev-change">Same as the previous period</p>
  const arrow = change.direction === 'up' ? '▲' : '▼'
  const percent = change.percent === null ? '' : ` (${Math.abs(change.percent)}%)`
  return (
    <p className="dev-change" data-direction={change.direction}>
      <span aria-hidden="true">{arrow}</span>
      <span className="visually-hidden">{change.direction === 'up' ? 'Up' : 'Down'}</span>
      {' '}{money.format(Math.abs(change.delta))}{percent} vs the previous period
    </p>
  )
}

export function LoadError({ error, hasData, onRetry }) {
  return (
    <div className="report-error">
      <p role="alert">{error}{hasData && ' · Showing the last figures that loaded.'}</p>
      <button type="button" className="manager-secondary-button" onClick={onRetry}>Try again</button>
    </div>
  )
}

function bucketLabel(bucket, unit) {
  if (unit === 'day') return shortDate.format(utcDay(bucket.start))
  return shortDate.formatRange(utcDay(bucket.start), utcDay(bucket.end))
}

function side(index, count) {
  return index < count / 2 ? 'start' : 'end'
}

function tickIndexes(count) {
  if (count <= 10) return null
  return new Set([0, 1, 2, 3].map((index) => Math.round((count - 1) * index / 3)))
}

// Tumble's net per day (or per week for long periods). Net can be negative when points cost more
// than the commission, so bars grow up or down from a zero line.
export function NetChart({ daily }) {
  const { unit, buckets } = chartBuckets(daily)
  const top = Math.max(0, ...buckets.map((bucket) => bucket.net))
  const bottom = Math.max(0, ...buckets.map((bucket) => -bucket.net))
  if (!top && !bottom) return <p className="daily-share-empty">No net revenue in this period.</p>

  const ticks = tickIndexes(buckets.length)
  const showValues = buckets.length <= 8
  const tickFormat = unit === 'week' || buckets.length > 7 ? monthDay : weekday

  return (
    <>
      <div className={'dev-bar-chart dev-net-chart' + (bottom ? ' has-negative' : '')}
        role="group" aria-label={`Your net by ${unit}, UTC payment dates`}>
        {buckets.map((bucket, index) => {
          const description = `${bucketLabel(bucket, unit)} · ${money.format(bucket.net)} net`
            + ` · ${plural(bucket.bookings, 'paid booking')}`
          const sign = bucket.net < 0 ? 'down' : 'up'
          const value = showValues && bucket.net !== 0 && <strong>{chartMoney.format(bucket.net)}</strong>
          return (
            <div className="dev-bar-column" key={bucket.start} role="img" aria-label={description} data-sign={sign}
              data-side={side(index, buckets.length)}>
              <div className="dev-net-up" style={{ flexGrow: top }}>
                {bucket.net > 0 && <>{value}<span style={{ height: bucket.net / top * 100 + '%' }} /></>}
              </div>
              <div className="dev-net-down" style={{ flexGrow: bottom }}>
                {bucket.net < 0 && <><span style={{ height: -bucket.net / bottom * 100 + '%' }} />{value}</>}
              </div>
              <span className="dev-tip" aria-hidden="true">{description}</span>
              {(!ticks || ticks.has(index)) && (
                <time dateTime={bucket.start}>{tickFormat.format(utcDay(bucket.start))}</time>
              )}
            </div>
          )
        })}
      </div>
      <details className="dev-table-view">
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr><th scope="col">{unit === 'day' ? 'Day' : 'Week'}</th><th scope="col">Paid bookings</th>
              <th scope="col">Revenue</th><th scope="col">Your net</th></tr>
          </thead>
          <tbody>
            {buckets.map((bucket) => (
              <tr key={bucket.start}>
                <th scope="row">{bucketLabel(bucket, unit)}</th>
                <td>{bucket.bookings}</td>
                <td>{money.format(bucket.revenue)}</td>
                <td>{money.format(bucket.net)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  )
}

const growthMetrics = [
  { key: 'active_buildings', label: 'Active buildings', noun: 'building', note: 'with a paid booking' },
  { key: 'active_residents', label: 'Active residents', noun: 'resident', note: 'with a paid booking' },
  { key: 'new_buildings', label: 'New buildings', noun: 'building', note: 'joined' },
  { key: 'new_residents', label: 'New residents', noun: 'resident', note: 'signed up' },
]

// The last 12 UTC months. Active counts come from booking history, so they cover every month;
// sign-ups only count accounts created after sign-up dates were recorded.
export function GrowthChart({ growth }) {
  const [metricKey, setMetricKey] = useState('active_buildings')
  const metric = growthMetrics.find((item) => item.key === metricKey)
  const months = growth.months
  const values = months.map((month) => month[metric.key])
  const maximum = Math.max(...values)
  const labelled = new Set([values.length - 1, values.indexOf(maximum)])
  const untracked = growth.untracked
  const hidden = metric.key === 'new_buildings' ? untracked.buildings
    : metric.key === 'new_residents' ? untracked.residents : 0

  return (
    <section className="report-panel dev-growth" aria-labelledby="dev-growth-title">
      <header>
        <div>
          <h2 id="dev-growth-title">Growth</h2>
          <p>Last 12 months · UTC</p>
        </div>
        <div className="report-presets" role="group" aria-label="Growth measure">
          {growthMetrics.map((item) => (
            <button key={item.key} type="button" aria-pressed={item.key === metricKey}
              onClick={() => setMetricKey(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
      </header>
      {maximum > 0 ? (
        <div className="dev-bar-chart dev-growth-chart" role="group" aria-label={metric.label + ' per month'}>
          {months.map((month, index) => {
            const day = utcDay(month.month + '-01')
            const description = `${longMonth.format(day)} · ${plural(month[metric.key], metric.noun)} ${metric.note}`
            return (
              <div className="dev-bar-column" key={month.month} role="img" aria-label={description}
                data-side={side(index, months.length)}>
                <div className="dev-net-up">
                  {labelled.has(index) && month[metric.key] > 0 && <strong>{month[metric.key]}</strong>}
                  <span style={{ height: month[metric.key] / maximum * 100 + '%' }} />
                </div>
                <span className="dev-tip" aria-hidden="true">{description}</span>
                <time dateTime={month.month}>{monthName.format(day)}</time>
              </div>
            )
          })}
        </div>
      ) : <p className="daily-share-empty">No {metric.label.toLowerCase()} in the last 12 months.</p>}
      {hidden > 0 && (
        <p className="dev-footnote">
          {plural(hidden, metric.noun)} joined before sign-up dates were recorded and {hidden === 1 ? "isn't" : "aren't"} counted here.
        </p>
      )}
    </section>
  )
}
