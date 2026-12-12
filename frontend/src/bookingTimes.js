// Booking starts are offered on the hour. Each machine has its own booking
// hours (open_hour to close_hour, building-local whole hours, default 7 AM to
// 10 PM), and a cycle must finish by closing unless the machine is open 24 hours.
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

function startAt(date, hour) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return null
  const [year, month, day] = date.split('-').map(Number)
  const start = new Date(year, month - 1, day, hour)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    return null
  }
  return start
}

function isoStamp(date) {
  return date.toISOString().replace('.000Z', 'Z')
}

// Older payment links carry a time label such as "2:00 PM".
export function bookingStartAt(date, time) {
  const match = /^(1[0-2]|[1-9]):00 (AM|PM)$/.exec(time ?? '')
  if (!match) return null
  const start = startAt(date, (Number(match[1]) % 12) + (match[2] === 'PM' ? 12 : 0))
  return start && isoStamp(start)
}

export function bookingDates(today = new Date()) {
  return Array.from({ length: 3 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index + 1)
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-')
  })
}

// Every hourly start on these dates. The server skips times outside each machine's hours.
export function bookingStarts(dates = bookingDates()) {
  return dates.flatMap((date) => dayHours.map((hour) => startAt(date, hour)).filter(Boolean).map(isoStamp))
}

// The hourly starts a resident can pick for this machine.
export function machineStarts(machine, dates = bookingDates()) {
  const open = machine.open_hour ?? DEFAULT_OPEN_HOUR
  const close = machine.close_hour ?? DEFAULT_CLOSE_HOUR
  const cycle = machine.duration_min * 60000
  return dates.flatMap((date) => {
    const closing = startAt(date, 0)
    if (!closing) return []
    closing.setHours(close)
    return dayHours.filter((hour) => hour >= open && hour < close)
      .map((hour) => startAt(date, hour))
      .filter((start) => openAllDay(machine) || start.getTime() + cycle <= closing.getTime())
      .map(isoStamp)
  })
}

// Choices for a manager's opening and closing selects.
export const openingHours = dayHours.map((hour) => ({ value: hour, label: formatHour(hour) }))
export const closingHours = dayHours.map((hour) => ({
  value: hour + 1,
  label: hour + 1 === 24 ? '12 AM (midnight)' : formatHour(hour + 1),
}))
