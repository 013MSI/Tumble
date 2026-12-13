import { useLayoutEffect, useRef } from 'react'
import { money } from './cart'
import './DailyShareChart.css'

const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })
const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const chartMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2,
})

export default function DailyShareChart({ daily, compact = false }) {
  const chart = useRef(null)
  const maximum = Math.max(...daily.map((day) => Number(day.building_share)))
  const hasEarnings = maximum > 0
  const start = daily[0]?.date
  const end = daily.at(-1)?.date
  const label = daily.length > 7 ? shortDay : weekday
  const dense = compact && daily.length > 7
  const ticks = [0, 1, 2, 3].map((index) => Math.round((daily.length - 1) * index / 3))

  // Start long timelines at the latest payment dates. Polling preserves the manager's scroll position.
  useLayoutEffect(() => {
    if (chart.current) chart.current.scrollLeft = chart.current.scrollWidth
  }, [start, end, hasEarnings])

  if (!hasEarnings) return <p className="daily-share-empty">No building earnings in this period.</p>

  return (
    <div
      ref={chart}
      className={`daily-share-chart${compact ? ' is-compact' : ''}${dense ? ' is-dense' : ''}`}
      role="region"
      aria-label="Building share by UTC payment date"
      tabIndex={compact ? undefined : 0}
    >
      {daily.map((day, index) => {
        const time = new Date(day.date + 'T00:00:00Z')
        const description = date.format(time) + ' · ' + money.format(day.building_share)
        return (
          <div className="daily-share-column" key={day.date} role="img" aria-label={description} title={description}>
            {!compact && <strong>{chartMoney.format(day.building_share)}</strong>}
            <span style={{ height: (Number(day.building_share) / maximum * 100) + '%' }} />
            {(!dense || ticks.includes(index)) && <time dateTime={day.date}>{label.format(time)}</time>}
          </div>
        )
      })}
    </div>
  )
}
