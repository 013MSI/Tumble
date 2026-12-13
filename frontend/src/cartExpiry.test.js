import assert from 'node:assert/strict'
import test from 'node:test'
import { expiredMessage, listNames, showExpiredNotice } from './cartExpiry.js'

test('machine names read naturally', () => {
  assert.equal(listNames(['Washer 2']), 'Washer 2')
  assert.equal(listNames(['Washer 2', 'Dryer 4']), 'Washer 2 and Dryer 4')
  assert.equal(listNames(['Washer 1', 'Washer 2', 'Dryer 4']), 'Washer 1, Washer 2 and Dryer 4')
})

test('the message names the machines and both choices', () => {
  assert.match(expiredMessage(['Washer 2']), /Washer 2 is no longer held.*Not now to clear your cart/)
  assert.match(expiredMessage(['Washer 2', 'Dryer 4']), /Washer 2 and Dryer 4 are no longer held/)
})

test('the popup shows on expiry but never during a payment', () => {
  const base = { expired: true, pending: false, paymentStarted: false }
  assert.equal(showExpiredNotice(base), true)
  assert.equal(showExpiredNotice({ ...base, expired: false }), false)
  assert.equal(showExpiredNotice({ ...base, pending: true }), false)
  assert.equal(showExpiredNotice({ ...base, paymentStarted: true }), false)
})
