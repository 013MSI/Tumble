import { buildingDate } from './buildingTime.js'

// The ring compares the entire available balance to the next whole dollar.
// This is a visual milestone only. Every point is already redeemable.
export function pointsProgress(balance) {
  const remaining = 100 - balance % 100
  const goal = balance + remaining
  return { remaining, goal, percent: 100 * balance / goal }
}

export function activityByDay(activity) {
  const days = new Map()
  for (const entry of activity) {
    const day = buildingDate(new Date(entry.created_at))
    if (!days.has(day)) days.set(day, [])
    days.get(day).push(entry)
  }
  return [...days]
}
