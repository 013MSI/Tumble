import assert from 'node:assert/strict'
import test from 'node:test'
import { invalidCardEdit, prefilledTestCard, validateTestCard } from './testCard.js'

const today = new Date(2026, 11, 31)
const validate = changes => validateTestCard({ ...prefilledTestCard, ...changes }, today)

test('typing allows partial test details but flags impossible edits immediately', () => {
  for (const [field, allowed, rejected] of [
    ['number', ['', '42', '4242 4242-'], ['4a', '12345678901234567']],
    ['expiry', ['1', '12 / ', '1234'], ['a', '12//34', '12345']],
    ['cvc', ['', '3', '1234'], ['12z', '12345']],
  ]) {
    for (const value of allowed) assert.equal(invalidCardEdit(field, value), false)
    for (const value of rejected) assert.equal(invalidCardEdit(field, value), true)
  }
})

test('supported test cards accept common formatting and accented names', () => {
  assert.deepEqual(validate({}), {})
  assert.deepEqual(validate({ number: '5555-5555-5555-4444', name: 'Zoë García' }), {})
  assert.deepEqual(validate({ number: '3782 822463 10005', cvc: '1234' }), {})
})

test('a card remains valid through its expiration month', () => {
  assert.deepEqual(validate({ expiry: '12 / 26' }), {})
  assert.deepEqual(validate({ expiry: '0127' }), {})
  assert.match(validate({ expiry: '11/26' }).expiry, /expired/i)
  for (const expiry of ['00/27', '13/27', '1/27', '']) {
    assert.deepEqual(Object.keys(validate({ expiry })), ['expiry'])
  }
})

test('security code errors apply only to the invalid field and follow the card brand', () => {
  for (const cvc of ['12', '1234', '1a3', '']) {
    assert.deepEqual(Object.keys(validate({ cvc })), ['cvc'])
  }
  assert.deepEqual(Object.keys(validate({ number: '378282246310005', cvc: '123' })), ['cvc'])
})

test('a simulated decline flags the card number alone', () => {
  const errors = validate({ number: '4000 0000 0000 0002' })
  assert.deepEqual(Object.keys(errors), ['number'])
  assert.match(errors.number, /declined/i)
})

test('repeated invalid submissions identify all rejected fields in focus order', () => {
  const invalid = { number: '123', expiry: '11/26', cvc: 'xx', name: '   ' }
  const errors = validate(invalid)
  assert.deepEqual(Object.keys(errors), ['number', 'expiry', 'cvc', 'name'])
  assert.deepEqual(validate(invalid), errors)
  assert.deepEqual(Object.keys(validate({ ...invalid, number: prefilledTestCard.number })), ['expiry', 'cvc', 'name'])
})
