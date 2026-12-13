import { useEffect, useState } from 'react'
import { devFilters } from './devData'

export const shortDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

export function utcDay(day) {
  return new Date(day + 'T00:00:00Z')
}

export function formatDay(iso, fallback = '—') {
  return iso ? shortDate.format(new Date(iso)) : fallback
}

export function plural(count, word) {
  return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`
}

// The chosen period lives in the URL, so reloading or sharing a page keeps it.
export function useDevPeriod() {
  const [period, setPeriod] = useState(() => devFilters(window.location.search))
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('start', period.startDate)
    params.set('end', period.endDate)
    window.history.replaceState(window.history.state, '', window.location.pathname + '?' + params)
  }, [period])
  return [period, setPeriod]
}
