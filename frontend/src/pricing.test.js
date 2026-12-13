import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCents, splitMachinePrice } from './pricing.js'

test('the $1 example shows 80 cents to the building', () => {
  assert.deepEqual(splitMachinePrice('1.00'), {
    priceCents: 100, tumbleCents: 20, buildingCents: 80,
  })
})

test('the $3.50 example keeps 70 cents for Tumble', () => {
  assert.deepEqual(splitMachinePrice('3.50'), {
    priceCents: 350, tumbleCents: 70, buildingCents: 280,
  })
})

test('rounding is in cents and the share always sums to the price', () => {
  assert.deepEqual(splitMachinePrice('0.03'), {
    priceCents: 3, tumbleCents: 1, buildingCents: 2,
  })
  for (const value of ['0', '0.01', '0.25', '1.99', '9999.99']) {
    const share = splitMachinePrice(value)
    assert.equal(share.tumbleCents + share.buildingCents, share.priceCents)
  }
})

test('reject malformed or out-of-range prices', () => {
  for (const value of ['-1.00', '1.001', '10000.00', 'abc', '', '2e2']) {
    assert.equal(splitMachinePrice(value), null)
  }
})

test('format cents for price display', () => {
  assert.equal(formatCents(350), '3.50')
})
