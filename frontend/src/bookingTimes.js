const slotHours = { '2:00 PM': 14, '3:00 PM': 15, '4:00 PM': 16 }
export const bookingTimes = Object.keys(slotHours)

export function bookingStartAt(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Object.hasOwn(slotHours, time)) return null

  const [year, month, day] = date.split('-').map(Number)
  const start = new Date(year, month - 1, day, slotHours[time])
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    return null
  }

  return start.toISOString().replace('.000Z', 'Z')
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

export function bookingStarts(dates = bookingDates()) {
  return dates.flatMap((date) => bookingTimes.map((time) => bookingStartAt(date, time)))
}
