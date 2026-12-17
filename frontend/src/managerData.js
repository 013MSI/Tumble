import { machineLabel, money } from './cart.js'

export { machineLabel as machineName }

export const machineStatuses = {
  available: 'Available',
  in_use: 'In use',
  maintenance: 'Maintenance',
  out_of_order: 'Unavailable',
}

export const offlineStatuses = ['maintenance', 'out_of_order']

export function roomSummary(machines) {
  const offline = machines.filter(machine => offlineStatuses.includes(machine.status))
  if (!machines.length) {
    return {
      title: 'Set up your laundry room',
      detail: 'Add your first washer or dryer to start taking bookings.',
      action: 'Add machine',
      query: '?add=1',
    }
  }
  if (!offline.length) {
    const available = machines.filter(machine => machine.status === 'available').length
    return {
      title: machines.length === 1 ? 'Your machine is in service' : 'All machines are in service',
      detail: available + ' available · ' + (machines.length - available) + ' in use',
      action: 'View machines',
      query: '',
    }
  }
  if (offline.length === 1) {
    const machine = offline[0]
    const name = machineLabel(machine)
    const status = machine.status === 'maintenance' ? 'under maintenance' : 'unavailable'
    return {
      title: '1 machine needs attention',
      shortTitle: name + ' is offline',
      detail: name + ' is ' + status + '.',
      action: 'Manage ' + name,
      query: '?machine=' + machine.machine_id,
    }
  }
  const maintenance = offline.filter(machine => machine.status === 'maintenance').length
  const unavailable = offline.length - maintenance
  return {
    title: offline.length + ' machines need attention',
    shortTitle: offline.length + ' machines offline',
    detail: [maintenance && maintenance + ' under maintenance', unavailable && unavailable + ' unavailable']
      .filter(Boolean).join(' · '),
    action: 'View offline machines',
    query: '?status=offline',
  }
}

export function outsideHoursNote(count) {
  if (!count) return ''
  return ` ${count} existing ${count === 1 ? 'booking is' : 'bookings are'} outside the new hours and will still go ahead.`
}

// What to tell the manager after saving a machine, including any refunds.
export function machineSavedMessage(machine) {
  const name = machineLabel(machine)
  if (!machine.outage) return name + ' saved.' + outsideHoursNote(machine.bookings_outside_hours)
  const { cancelled_count: count, refund_total: total, released_holds: holds } = machine.outage
  const state = machine.status === 'maintenance' ? 'under maintenance' : 'unavailable'
  const released = holds ? ` ${holds} cart ${holds === 1 ? 'hold' : 'holds'} released.` : ''
  return `${name} is now ${state}. ${count} ${count === 1 ? 'booking' : 'bookings'} cancelled. ${money.format(total)} refunded.${released}`
}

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

// What a machine is doing now or next, as one short line.
export function machineSchedule(machine) {
  if (machine.status === 'maintenance') return 'Offline for repairs'
  if (machine.status === 'out_of_order') return 'Out of service'
  if (machine.active_booking_until) return 'Until ' + reservationTime(machine.active_booking_until)
  if (machine.next_booking_at) return 'Next at ' + reservationTime(machine.next_booking_at)
  return 'No bookings'
}

// Problems the server would also reject, shown before saving.
export function hoursProblem(open, close, cycle) {
  if (close <= open) return 'Closing time must be after opening time.'
  if (Number(cycle) > (close - open) * 60) return `A ${cycle}-minute cycle doesn’t fit in these hours.`
  return ''
}
