import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getWaitlist, joinWaitlist, leaveWaitlist, skipWaitlistOffer } from './residentExtras.js'
import { offerTimeLeft, waitingStatus, waitlistView } from './waitlistState.js'

const day = '2030-03-05'
const nextDay = '2030-03-06'
const waiting = { waitlist_id: 4, machine_id: 1, date: day, position: 0, offer: null }
const offer = { offer_id: 7, expires_at: '2030-03-01T16:10:00Z' }

test('join appears only for a confirmed, fully booked machine and day', () => {
  assert.equal(waitlistView(null, 1, day).canJoin, false)
  assert.equal(waitlistView({ eligible: false, entries: [] }, 1, day).canJoin, false)
  const data = { eligible: true, entries: [waiting] }
  assert.deepEqual(waitlistView(data, 1, day), { entries: [waiting], canJoin: false })
  assert.deepEqual(waitlistView(data, 1, nextDay), { entries: [], canJoin: true })
  assert.deepEqual(waitlistView(data, 2, day), { entries: [], canJoin: true })
})

test('the booking overview keeps active offers and positions without a generic join action', () => {
  const entries = [waiting, { waitlist_id: 5, machine_id: 2, date: day, offer }]
  assert.deepEqual(waitlistView({ eligible: true, entries }), { entries: [entries[1], waiting], canJoin: false })
  assert.deepEqual(waitlistView({ eligible: false, entries }, 2, day), { entries: [entries[1]], canJoin: false })
})

test('a legacy type-wide entry cannot promise a place in a machine-specific queue', () => {
  assert.match(waitingStatus(waiting), /next in line/)
  assert.match(waitingStatus({ ...waiting, position: 2 }), /2 ahead/)
  assert.match(waitingStatus({ ...waiting, machine_id: null, date: null }), /inactive/)
})

test('the offer clock respects the server deadline even when the device clock is wrong', () => {
  const server = '2030-03-01T16:08:00Z'
  const received = Date.parse('2030-03-01T17:00:00Z')
  assert.equal(offerTimeLeft(offer, server, received, received + 15000), 105000)
  assert.equal(offerTimeLeft(offer, server, received, received + 120000), 0)
  assert.equal(offerTimeLeft(offer, server, received, received + 180000), 0)
  assert.equal(offerTimeLeft(offer, undefined, received, received), 0)
})

test('requests target the selected machine and date, and skip only the displayed offer', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.method, options.body && JSON.parse(options.body)])
    return Response.json({})
  })
  await getWaitlist()
  await getWaitlist(1, day)
  await joinWaitlist(1, day)
  await skipWaitlistOffer(4, offer.offer_id)
  await leaveWaitlist(4)
  const path = '/api/resident/waitlist'
  assert.deepEqual(calls, [
    [path, 'GET', undefined],
    [path + '?machine_id=1&date=' + day, 'GET', undefined],
    [path, 'POST', { machine_id: 1, date: day }],
    [path + '/4/skip', 'POST', { offer_id: 7 }],
    [path + '/4/leave', 'POST', undefined],
  ])
})
