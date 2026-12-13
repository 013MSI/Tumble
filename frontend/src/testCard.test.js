import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cardLabel, checkoutCard, isDeclineCard, prefilledTestCard, validateCardLabel, validateTestCard,
} from './testCard.js'

const today = new Date(2026, 11, 1)
const visa = { card_id: 2, brand: 'visa', last_four: '0042', nickname: 'Everyday' }
const amex = { card_id: 1, brand: 'amex', last_four: '0005', nickname: '' }

test('HTTP uses a demo only when there are no saved cards and never opens manual entry', () => {
  assert.equal(checkoutCard(null, null, 'http:'), null)
  assert.deepEqual(checkoutCard([], null, 'http:'), { demo: true })
  assert.deepEqual(checkoutCard([], 'manual', 'http:'), { demo: true })
  assert.deepEqual(checkoutCard([visa], 'manual', 'http:'), visa)
})

test('checkout selects the newest saved card, honors a choice and reflects edits and removals', () => {
  for (const protocol of ['http:', 'https:']) {
    assert.equal(checkoutCard([visa, amex], null, protocol), visa)
    assert.equal(checkoutCard([visa, amex], 1, protocol), amex)
    const edited = { ...amex, last_four: '0009' }
    assert.equal(checkoutCard([visa, edited], 1, protocol), edited)
    assert.equal(checkoutCard([visa], 1, protocol), visa)
  }
})

test('saved card labels are masked, preserve leading zeros and flag the demo decline', () => {
  assert.equal(cardLabel(visa), 'Visa •••• 0042')
  assert.equal(isDeclineCard({ ...visa, last_four: '0002' }), true)
  assert.equal(isDeclineCard({ ...amex, last_four: '0002' }), false)
  assert.equal(isDeclineCard(visa), false)
})

test('card details only accept known brands, four test digits and a short nickname', () => {
  assert.equal(validateCardLabel(visa), '')
  assert.equal(validateCardLabel(amex), '')
  for (const invalid of [{ brand: 'unknown' }, { last_four: '1a23' }, { last_four: '123' },
    { last_four: '12345' }, { nickname: 'a'.repeat(31) }, { nickname: '1234 5678' }]) {
    assert.ok(validateCardLabel({ ...visa, ...invalid }))
  }
})

test('HTTPS keeps one-time manual entry available with or without saved cards', () => {
  assert.deepEqual(checkoutCard([], null, 'https:'), { manual: true })
  assert.deepEqual(checkoutCard([visa], 'manual', 'https:'), { manual: true })
  const card = prefilledTestCard
  assert.deepEqual(validateTestCard(card, today), {})
  assert.match(validateTestCard({ ...card, number: '4000 0000 0000 0002' }, today).number, /declin/i)
})

test('manual American Express cards require a four-digit security code', () => {
  const card = { ...prefilledTestCard, number: '3782 822463 10005', cvc: '123' }
  assert.deepEqual(Object.keys(validateTestCard(card, today)), ['cvc'])
  assert.deepEqual(validateTestCard({ ...card, cvc: '1234' }, today), {})
})

test('manual validation reports each invalid field independently', () => {
  const errors = validateTestCard({ number: '123', expiry: '11 / 26', cvc: 'xx', name: '  ' }, today)
  assert.deepEqual(Object.keys(errors).sort(), ['cvc', 'expiry', 'name', 'number'])
  assert.match(errors.expiry, /expired/i)
})
