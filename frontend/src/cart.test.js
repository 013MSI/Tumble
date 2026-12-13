import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byDay, editUrl, overlapsCart, reconcileHolds, sameSlot, slotKey } from './cart.js'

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

test('two times on one machine are separate lines', () => {
  const early = { ...washer, start_at: '2026-12-12T20:00:00Z', end_at: '2026-12-12T20:35:00Z' }
  const late = { ...washer, start_at: '2026-12-12T21:00:00Z', end_at: '2026-12-12T21:35:00Z' }
  const both = { items: [early, late], expires_at: saved.expires_at }
  assert.equal(reconcileHolds(both, { ...both, server_time: active.server_time }).notice, undefined)
  const { cart, notice } = reconcileHolds(both, { ...both, server_time: active.server_time, items: [late] })
  assert.deepEqual(cart.items, [late])
  assert.match(notice, /Washer 1 is no longer held/)
  assert.equal(sameSlot(early, { ...early, start_at: '2026-12-12T20:00:00.000Z' }), true)
  assert.equal(sameSlot(early, late), false)
  assert.equal(slotKey(early) === slotKey(late), false)
  assert.equal(overlapsCart([early], 1, '2026-12-12T20:30:00Z', '2026-12-12T21:05:00Z'), true)
  assert.equal(overlapsCart([early], 1, '2026-12-12T20:35:00Z', '2026-12-12T21:10:00Z'), false)
  assert.equal(overlapsCart([early], 2, '2026-12-12T20:00:00Z', '2026-12-12T20:35:00Z'), false)
  assert.equal(overlapsCart([early], 1, early.start_at, early.end_at, early), false)
  assert.equal(overlapsCart([early], 1, early.start_at, Date.parse(early.start_at) + 35 * 60000), true)
  assert.equal(editUrl(early), '/book?machine=1&edit=2026-12-12T20%3A00%3A00Z')
})

test('only a changed selection or price requires review', () => {
  assert.equal(reconcileHolds(saved, active).notice, undefined)
  const updated = { ...active, items: [washer, { ...dryer, amount: '2.25' }] }
  assert.match(reconcileHolds(saved, updated).notice, /prices/)
})

test('cart lines group by building date, keeping their order', () => {
  // 03:00 UTC on Dec 13 is still Dec 12 in New York.
  const late = { machine_id: 1, start_at: '2026-12-13T03:00:00Z' }
  const next = { machine_id: 1, start_at: '2026-12-13T15:00:00Z' }
  const other = { machine_id: 4, start_at: '2026-12-13T16:00:00Z' }
  assert.deepEqual(byDay([late, next, other]), [['2026-12-12', [late]], ['2026-12-13', [next, other]]])
})
