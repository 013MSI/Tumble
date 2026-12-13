import assert from 'node:assert/strict'
import test from 'node:test'
import { initialTestCard, prefilledTestCard, testCards, validateTestCard } from './testCard.js'

const today = new Date(2026, 11, 1)

test('HTTP defaults to a Visa choice and successful test cards never expire', () => {
  assert.deepEqual(initialTestCard('http:'), { choice: 'visa' })
  assert.deepEqual(initialTestCard('file:'), { choice: 'visa' })
  assert.deepEqual(testCards.map(card => card.id).sort(), ['amex', 'declined', 'mastercard', 'visa'])
  for (const choice of ['visa', 'mastercard', 'amex']) {
    assert.deepEqual(validateTestCard({ choice }, new Date(2040, 0, 1)), {})
  }
})

test('the picker reports declined and unknown cards on the choice itself', () => {
  const declined = validateTestCard({ choice: 'declined' })
  assert.deepEqual(Object.keys(declined), ['choice'])
  assert.match(declined.choice, /declin/i)
  assert.deepEqual(Object.keys(validateTestCard({ choice: 'unknown' })), ['choice'])
})

test('HTTPS keeps the prefilled manual card and detects a declined number', () => {
  const card = initialTestCard('https:')
  assert.deepEqual(card, prefilledTestCard)
  assert.deepEqual(validateTestCard(card, today), {})
  assert.match(validateTestCard({ ...card, number: '4000 0000 0000 0002' }, today).number, /declin/i)
})

test('manual American Express cards require a four-digit security code', () => {
  const card = { ...initialTestCard('https:'), number: '3782 822463 10005', cvc: '123' }
  assert.deepEqual(Object.keys(validateTestCard(card, today)), ['cvc'])
  assert.deepEqual(validateTestCard({ ...card, cvc: '1234' }, today), {})
})

test('manual validation reports each invalid field independently', () => {
  const errors = validateTestCard({ number: '123', expiry: '11 / 26', cvc: 'xx', name: '  ' }, today)
  assert.deepEqual(Object.keys(errors).sort(), ['cvc', 'expiry', 'name', 'number'])
  assert.match(errors.expiry, /expired/i)
})
