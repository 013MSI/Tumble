import { createContext, useContext } from 'react'
import { buildingDate, buildingFormat } from './buildingTime.js'

export const CartContext = createContext(null)
export const cartLimit = 5
export const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
// Booking times read in building time, like the hours managers set.
export const cycleTime = buildingFormat({ hour: 'numeric', minute: '2-digit' })
export const cartDate = buildingFormat({ weekday: 'long', month: 'long', day: 'numeric' })

export function useCart() {
  return useContext(CartContext)
}

export function machineLabel(item) {
  return ((item.machine_type ?? item.type) === 'dryer' ? 'Dryer ' : 'Washer ') + item.machine_id
}

// A cart line is one machine at one start time. The same machine can be in
// the cart more than once, at different times.
export function sameSlot(a, b) {
  return a.machine_id === b.machine_id &&
    (a.start_at === b.start_at || Date.parse(a.start_at) === Date.parse(b.start_at))
}

export function slotKey(item) {
  return item.machine_id + '@' + item.start_at
}

// The Book page for changing one cart line's time.
export function editUrl(item) {
  return '/book?machine=' + item.machine_id + '&edit=' + encodeURIComponent(item.start_at)
}

// Other cart times on this machine that would overlap a cycle from start to end.
// Times can be ISO strings or milliseconds.
export function overlapsCart(items, machineId, start, end, except) {
  const [from, to] = [start, end].map(value => new Date(value).getTime())
  return items.some(item => item !== except && item.machine_id === machineId &&
    Date.parse(item.start_at) < to && from < Date.parse(item.end_at))
}

// A normal expiry keeps the selections editable. A hold removed before the
// deadline (for example by an outage) must disappear from the payable cart.
export function reconcileHolds(saved, current) {
  if (!current.items.length && (!saved.expires_at || Date.parse(saved.expires_at) <= Date.parse(current.server_time))) {
    return { cart: { ...saved, expires_at: null } }
  }
  const removed = saved.items.filter(item => !current.items.some(row => sameSlot(row, item)))
  if (removed.length) {
    const names = removed.map(machineLabel).join(', ')
    const notice = `${names} ${removed.length === 1 ? 'is' : 'are'} no longer held. Your cart has been updated.`
    return { cart: current, notice }
  }
  const changed = current.items.some(row => !saved.items.some(item =>
    sameSlot(item, row) && item.start_at === row.start_at &&
    item.end_at === row.end_at && item.amount === row.amount
  ))
  return { cart: current, notice: changed ? 'Your cart changed. Review the latest times and prices.' : undefined }
}

// Lines grouped by building date, in order: [[date, lines], ...].
export function byDay(items) {
  const days = new Map()
  for (const item of items) {
    const date = localDate(item.start_at)
    days.set(date, [...(days.get(date) ?? []), item])
  }
  return [...days]
}

export function cartTotal(items) {
  const cents = items.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0)
  return (cents / 100).toFixed(2)
}

// The building's calendar date for a booking timestamp, as YYYY-MM-DD.
export function localDate(timestamp) {
  return buildingDate(timestamp)
}

export function dryerStarts(items) {
  const ends = items.filter((item) =>
    item.machine_type === 'washer' && localDate(item.end_at) === localDate(item.start_at)
  ).map((item) => item.end_at)
  return [...new Set(ends)].sort()
}

export function cartCountdown(expiresAt, now) {
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000))
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0')
  return minutes + ':' + String(seconds % 60).padStart(2, '0')
}
