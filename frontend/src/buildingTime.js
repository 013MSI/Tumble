// Booking hours and dates are in the building's time zone, whatever time zone
// the resident's browser uses. These helpers never read the browser's zone.
export const BUILDING_TIME_ZONE = 'America/New_York'

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: BUILDING_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

// The building's wall-clock reading of an instant.
export function buildingParts(instant) {
  const parts = {}
  for (const { type, value } of partsFormat.formatToParts(new Date(instant))) {
    if (type !== 'literal') parts[type] = Number(value)
  }
  return parts
}

// The building's calendar date for an instant, as YYYY-MM-DD.
export function buildingDate(instant) {
  const { year, month, day } = buildingParts(instant)
  return [year, month, day].map((part) => String(part).padStart(2, '0')).join('-')
}

function parseDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '')
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return { year, month, day }
}

// How far the building's clock is ahead of UTC at an instant, in milliseconds.
function offsetAt(time) {
  const { year, month, day, hour, minute, second } = buildingParts(time)
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(time / 1000) * 1000
}

// The instant the building's clock reads `hour`:00 on `date` (hour 24 is the
// next midnight), or null for an invalid date. During the spring-forward gap
// the hour does not exist, and this returns null too.
export function buildingInstant(date, hour) {
  const parsed = parseDate(date)
  if (!parsed || !Number.isInteger(hour) || hour < 0 || hour > 24) return null
  const wallClock = Date.UTC(parsed.year, parsed.month - 1, parsed.day, hour)
  let time = wallClock - offsetAt(wallClock)
  time = wallClock - offsetAt(time)
  const reading = buildingParts(time)
  const expected = new Date(wallClock)
  if (reading.hour !== expected.getUTCHours() || reading.day !== expected.getUTCDate()) return null
  return new Date(time)
}

// A YYYY-MM-DD date some days after another.
export function addDays(date, days) {
  const { year, month, day } = parseDate(date)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

// An instant to format a date-only label with building-time formatters.
export function dateLabelInstant(date) {
  return buildingInstant(date, 12)
}

export function buildingFormat(options) {
  return new Intl.DateTimeFormat('en-US', { ...options, timeZone: BUILDING_TIME_ZONE })
}
