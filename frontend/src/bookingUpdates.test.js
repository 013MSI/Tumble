import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { notifyBookingUpdate, subscribeToBookingUpdates } from './bookingUpdates.js'

let tick

// Just enough of a browser for the poller: events, one interval and storage.
beforeEach(() => {
  const win = new EventTarget()
  win.setInterval = callback => {
    tick = callback
    return 1
  }
  win.clearInterval = () => {
    tick = null
  }
  win.localStorage = { setItem() {} }
  const doc = new EventTarget()
  doc.hidden = false
  globalThis.window = win
  globalThis.document = doc
})

function setHidden(hidden) {
  document.hidden = hidden
  document.dispatchEvent(new Event('visibilitychange'))
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('polls only while the tab is visible and refreshes when it comes back', async () => {
  let calls = 0
  const stop = subscribeToBookingUpdates(() => { calls += 1 })

  tick()
  await settle()
  assert.equal(calls, 1)

  setHidden(true)
  tick()
  tick()
  await settle()
  assert.equal(calls, 1, 'hidden tabs skip polls')

  setHidden(false)
  await settle()
  assert.equal(calls, 2, 'returning to the tab refreshes at once')
  stop()
})

test('a booking change on this page or in another tab refreshes at once', async () => {
  let calls = 0
  const stop = subscribeToBookingUpdates(() => { calls += 1 })

  notifyBookingUpdate()
  await settle()
  assert.equal(calls, 1)

  const otherTab = new Event('storage')
  otherTab.key = 'tumble-booking-updated'
  window.dispatchEvent(otherTab)
  await settle()
  assert.equal(calls, 2)
  stop()
})

test('a refresh requested mid-request runs once afterwards, not in parallel', async () => {
  let calls = 0
  let finish
  const stop = subscribeToBookingUpdates(() => {
    calls += 1
    return new Promise(resolve => { finish = resolve })
  })

  tick()
  tick()
  tick()
  assert.equal(calls, 1, 'one request at a time')
  finish()
  await settle()
  assert.equal(calls, 2, 'the queued refreshes collapse into one')
  finish()
  stop()
})

test('unsubscribing stops polling and listening', async () => {
  let calls = 0
  const stop = subscribeToBookingUpdates(() => { calls += 1 })
  stop()

  assert.equal(tick, null)
  notifyBookingUpdate()
  setHidden(false)
  await settle()
  assert.equal(calls, 0)
})
