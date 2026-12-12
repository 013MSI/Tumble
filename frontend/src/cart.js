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
