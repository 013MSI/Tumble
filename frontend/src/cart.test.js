import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reconcileHolds } from './cart.js'

const washer = { machine_id: 1, machine_type: 'washer', amount: '2.50' }
const dryer = { machine_id: 4, machine_type: 'dryer', amount: '2.00' }
const saved = { items: [washer, dryer], expires_at: '2026-12-12T19:05:00.000000Z' }
const active = { ...saved, server_time: '2026-12-12T19:04:00.000000Z' }

test('an early release removes only the failed machine without extending the hold', () => {
  const { cart, notice } = reconcileHolds(saved, { ...active, items: [dryer] })
  assert.deepEqual(cart.items, [dryer])
  assert.equal(cart.expires_at, saved.expires_at)
  assert.match(notice, /Washer 1/)
  assert.doesNotMatch(notice, /Dryer 4/)
})

test('an empty cart before expiry releases the last selection', () => {
  const { cart, notice } = reconcileHolds(saved, { ...active, items: [], expires_at: null })
  assert.deepEqual(cart.items, [])
  assert.match(notice, /no longer held/)
})

test('ordinary expiry keeps the choices editable', () => {
  const current = { server_time: saved.expires_at, items: [], expires_at: null }
  assert.deepEqual(reconcileHolds(saved, current), { cart: { ...saved, expires_at: null } })
})

test('only a changed selection or price requires review', () => {
  assert.equal(reconcileHolds(saved, active).notice, undefined)
  const updated = { ...active, items: [washer, { ...dryer, amount: '2.25' }] }
  assert.match(reconcileHolds(saved, updated).notice, /prices/)
})
