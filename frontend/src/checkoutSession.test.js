import assert from 'node:assert/strict'
import test from 'node:test'
import { checkoutPoints } from './checkoutSession.js'

test('new earnings do not change an opted-in discount or apply points automatically', () => {
  assert.equal(checkoutPoints(250, 125, 0).cashCents, 250)
  assert.deepEqual(checkoutPoints(250, 125, 75), {
    availablePoints: 125, selectedPoints: 75, cashCents: 175, needsReview: false,
  })
})

test('a balance drop requires review before charging more to a card', () => {
  assert.deepEqual(checkoutPoints(250, 0, 250), {
    availablePoints: 0, selectedPoints: 250, cashCents: 0, needsReview: true,
  })
  assert.equal(checkoutPoints(250, 0, 0).needsReview, false)
})

test('a payment retry keeps the original redemption even if the debit already posted', () => {
  assert.deepEqual(checkoutPoints(250, 0, 0, { points_to_redeem: 225 }), {
    availablePoints: 0, selectedPoints: 225, cashCents: 25, needsReview: false,
  })
  assert.equal(checkoutPoints(250, 300, 100, {}).selectedPoints, 0)
})
