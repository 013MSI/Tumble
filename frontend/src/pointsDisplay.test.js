import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityByDay, pointsProgress } from './pointsDisplay.js'

test('the ring represents the full balance toward the next dollar', () => {
  assert.deepEqual(pointsProgress(102), { remaining: 98, goal: 200, percent: 51 })
  assert.deepEqual(pointsProgress(320), { remaining: 80, goal: 400, percent: 80 })
})

test('zero, one point short and exact dollars have a valid next target', () => {
  assert.deepEqual(pointsProgress(0), { remaining: 100, goal: 100, percent: 0 })
  assert.deepEqual(pointsProgress(99), { remaining: 1, goal: 100, percent: 99 })
  assert.deepEqual(pointsProgress(100), { remaining: 100, goal: 200, percent: 50 })
})

test('activity keeps ledger order and groups dates at building midnight', () => {
  const returned = { event: 'returned', created_at: '2026-12-13T05:00:00Z' }
  const used = { event: 'redeemed', created_at: '2026-12-13T04:59:59Z' }
  const earned = { event: 'earned', created_at: '2026-12-12T22:00:00Z' }
  assert.deepEqual(activityByDay([returned, used, earned]), [
    ['2026-12-13', [returned]],
    ['2026-12-12', [used, earned]],
  ])
  assert.deepEqual(activityByDay([]), [])
})
