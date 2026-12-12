import { machineLabel } from './cart.js'

export { machineLabel as machineName }

export const machineStatuses = {
  available: 'Available',
  in_use: 'In use',
  maintenance: 'Maintenance',
  out_of_order: 'Unavailable',
}

export const offlineStatuses = ['maintenance', 'out_of_order']

export function initials(name) {
  const words = name.trim().split(/\s+/)
  const parts = words.length > 1 ? [words[0], words.at(-1)] : words
  return parts.map(word => Array.from(word)[0]).join('').toUpperCase()
}

// Reports count both boundary dates and always group payments by UTC day.
export function reportPeriod(days, endDate = new Date().toISOString().slice(0, 10)) {
  const start = new Date(endDate + 'T00:00:00Z')
  start.setUTCDate(start.getUTCDate() - days + 1)
  return { startDate: start.toISOString().slice(0, 10), endDate }
}

const timeZone = 'America/New_York'
const day = new Intl.DateTimeFormat('en-US', { timeZone })
const date = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' })
const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })

export function reservationTime(iso, now = new Date()) {
  const at = new Date(iso)
  const suffix = day.format(at) === day.format(now) ? '' : ' on ' + date.format(at)
  return time.format(at) + suffix
}
