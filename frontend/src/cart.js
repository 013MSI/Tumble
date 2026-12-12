import { createContext, useContext } from 'react'

export const CartContext = createContext(null)
export const cartLimit = 5
export const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const cycleTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
export const cartDate = new Intl.DateTimeFormat('en-US', {
  weekday: 'long', month: 'long', day: 'numeric',
})

export function useCart() {
  return useContext(CartContext)
}

export function machineLabel(item) {
  return ((item.machine_type ?? item.type) === 'dryer' ? 'Dryer ' : 'Washer ') + item.machine_id
}

// A normal expiry keeps the selections editable. A hold removed before the
// deadline (for example by an outage) must disappear from the payable cart.
export function reconcileHolds(saved, current) {
  if (!current.items.length && (!saved.expires_at || Date.parse(saved.expires_at) <= Date.parse(current.server_time))) {
    return { cart: { ...saved, expires_at: null } }
  }
  const removed = saved.items.filter(item => !current.items.some(row => row.machine_id === item.machine_id))
  if (removed.length) {
    const names = removed.map(machineLabel).join(', ')
    const notice = `${names} ${removed.length === 1 ? 'is' : 'are'} no longer held. Your cart has been updated.`
    return { cart: current, notice }
  }
  const changed = current.items.some(row => !saved.items.some(item =>
    item.machine_id === row.machine_id && item.start_at === row.start_at &&
    item.end_at === row.end_at && item.amount === row.amount
  ))
  return { cart: current, notice: changed ? 'Your cart changed. Review the latest times and prices.' : undefined }
}

export function cartTotal(items) {
  const cents = items.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0)
  return (cents / 100).toFixed(2)
}

export function localDate(timestamp) {
  const date = new Date(timestamp)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-')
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
