import { addDays, buildingDate, buildingInstant } from './buildingTime.js'

// Booking starts are offered on the hour, in the building's time zone (never the
// browser's). Each machine has its own booking hours (open_hour to close_hour,
// whole hours of building time, default 7 AM to 10 PM), and a cycle must finish
// by closing unless the machine is open 24 hours.
export const DEFAULT_OPEN_HOUR = 7
export const DEFAULT_CLOSE_HOUR = 22
const dayHours = Array.from({ length: 24 }, (_, hour) => hour)

export function formatHour(hour) {
  const clock = hour % 24
  return `${clock % 12 || 12} ${clock < 12 ? 'AM' : 'PM'}`
}

export function openAllDay(machine) {
  return machine.open_hour === 0 && machine.close_hour === 24
}

export function hoursLabel(machine) {
  if (machine.open_hour == null || machine.close_hour == null) return ''
  if (openAllDay(machine)) return 'Open 24 hours'
  return `${formatHour(machine.open_hour)} – ${formatHour(machine.close_hour)}`
}

function isoStamp(date) {
  return date.toISOString().replace('.000Z', 'Z')
}

// Older payment links carry a time label such as "2:00 PM".
export function bookingStartAt(date, time) {
  const match = /^(1[0-2]|[1-9]):00 (AM|PM)$/.exec(time ?? '')
  if (!match) return null
  const start = buildingInstant(date, (Number(match[1]) % 12) + (match[2] === 'PM' ? 12 : 0))
  return start && isoStamp(start)
}

// Residents can book from tomorrow through this many days ahead.
export const BOOKING_DAYS = 30

// The calendar days at the building a resident can book, from tomorrow on.
export function bookingDates(now = new Date(), days = BOOKING_DAYS) {
  const today = buildingDate(now)
  return Array.from({ length: days }, (_, index) => addDays(today, index + 1))
}

// Every hourly start on these dates. The server skips times outside each machine's hours.
export function bookingStarts(dates = bookingDates()) {
  return dates.flatMap((date) => dayHours.map((hour) => buildingInstant(date, hour)).filter(Boolean).map(isoStamp))
}

// The hourly starts a resident can pick for this machine.
export function machineStarts(machine, dates = bookingDates()) {
  const open = machine.open_hour ?? DEFAULT_OPEN_HOUR
  const close = machine.close_hour ?? DEFAULT_CLOSE_HOUR
  const cycle = machine.duration_min * 60000
  return dates.flatMap((date) => {
    const closing = buildingInstant(date, close)
    if (!closing) return []
    return dayHours.filter((hour) => hour >= open && hour < close)
      .map((hour) => buildingInstant(date, hour))
      .filter((start) => start && (openAllDay(machine) || start.getTime() + cycle <= closing.getTime()))
      .map(isoStamp)
  })
}

// Choices for a manager's opening and closing selects.
export const openingHours = dayHours.map((hour) => ({ value: hour, label: formatHour(hour) }))
export const closingHours = dayHours.map((hour) => ({
  value: hour + 1,
  label: hour + 1 === 24 ? '12 AM (midnight)' : formatHour(hour + 1),
}))
