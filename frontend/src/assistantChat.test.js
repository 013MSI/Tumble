import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assistantCartId, confirmProblem, loadConversation, proposalItem, proposalTimes, saveConversation,
} from './assistantChat.js'

const proposal = {
  machine_id: 2, machine_type: 'washer', amount: '2.50',
  start_at: '2030-03-06T01:00:00Z', end_at: '2030-03-06T01:35:00Z',
}
const emptyCart = { items: [], loading: false, pending: false, expired: false, id: undefined }

test('a proposal becomes a cart line with only the cart fields', () => {
  assert.deepEqual(proposalItem({ ...proposal, extra: 'ignored' }), {
    machine_id: 2, machine_type: 'washer', amount: '2.50',
    start_at: '2030-03-06T01:00:00Z', end_at: '2030-03-06T01:35:00Z',
  })
})

test('proposal times read in building time', () => {
  // 01:00 UTC on Mar 6 is 8 PM on Mar 5 in New York.
  const { day, time } = proposalTimes(proposal)
  assert.equal(day, 'Tuesday, March 5')
  // Intl puts thin spaces around the dash; compare with plain spaces.
  assert.equal(time.replace(/\s/g, ' '), '8:00 – 8:35 PM')
})

test('confirm is blocked when the cart cannot take this proposal', () => {
  assert.equal(confirmProblem(emptyCart, proposal), '')
  assert.match(confirmProblem({ ...emptyCart, pending: true }, proposal), /last payment/)
  assert.match(confirmProblem({ ...emptyCart, items: [proposal], expired: true }, proposal), /expired/)
  assert.equal(confirmProblem({ ...emptyCart, items: [proposal] }, proposal),
    'Washer 2 is already in your cart at that time.')
  // The same washer at a later time can still be added.
  const later = { ...proposal, start_at: '2030-03-06T02:00:00Z', end_at: '2030-03-06T02:35:00Z' }
  assert.equal(confirmProblem({ ...emptyCart, items: [proposal] }, later), '')

  const otherDay = { machine_id: 3, machine_type: 'dryer', start_at: '2030-03-07T15:00:00Z' }
  // A cart can hold times on different days.
  assert.equal(confirmProblem({ ...emptyCart, items: [otherDay] }, proposal), '')
  const sameDay = { machine_id: 3, machine_type: 'dryer', start_at: '2030-03-05T15:00:00Z' }
  assert.equal(confirmProblem({ ...emptyCart, items: [sameDay] }, proposal), '')

  const full = Array.from({ length: 5 }, (_, index) => ({ ...sameDay, machine_id: 10 + index }))
  assert.equal(confirmProblem({ ...emptyCart, items: full }, proposal), 'Your cart is full.')
})

test('only a live cart narrows the search', () => {
  assert.equal(assistantCartId(emptyCart), undefined)
  assert.equal(assistantCartId({ ...emptyCart, id: 'c1', items: [proposal] }), 'c1')
  assert.equal(assistantCartId({ ...emptyCart, id: 'c1', items: [proposal], expired: true }), undefined)
})

test('the conversation is saved per tab and survives bad storage', () => {
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
  assert.deepEqual(loadConversation(storage, 'k'), { open: false, messages: [], previousIntent: null })

  const messages = Array.from({ length: 40 }, (_, index) => ({ role: 'resident', text: 'm' + index }))
  saveConversation(storage, 'k', { open: true, messages, previousIntent: { action: 'find' } })
  const loaded = loadConversation(storage, 'k')
  assert.equal(loaded.open, true)
  assert.equal(loaded.messages.length, 30)
  assert.equal(loaded.messages.at(-1).text, 'm39')

  store.set('k', '{not json')
  assert.deepEqual(loadConversation(storage, 'k').messages, [])
  const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.deepEqual(loadConversation(broken, 'k').messages, [])
  saveConversation(broken, 'k', { open: false, messages: [], previousIntent: null })
})
