import { cartDate, cartLimit, cycleTime, localDate, machineLabel } from './cart.js'

export const assistantExamples = [
  'Book me a washer tonight after 8',
  'Dryer tomorrow morning',
  'Next available washer',
]

// A proposal from the assistant, as a cart line. Confirming only holds it in the
// cart; the resident still pays through the normal checkout.
export function proposalItem(proposal) {
  return {
    machine_id: proposal.machine_id,
    machine_type: proposal.machine_type,
    start_at: proposal.start_at,
    end_at: proposal.end_at,
    amount: proposal.amount,
  }
}

// Why a proposal can't be added to the cart right now, or '' if it can.
export function confirmProblem(cart, proposal) {
  if (cart.loading) return 'Loading your cart…'
  if (cart.pending) return 'Review your last payment before adding more.'
  if (cart.expired) return 'Your cart hold expired. Review your cart first.'
  if (cart.items.length >= cartLimit) return 'Your cart is full.'
  if (cart.items.some((item) => item.machine_id === proposal.machine_id)) {
    return `${machineLabel(proposal)} is already in your cart.`
  }
  if (cart.items.length && localDate(cart.items[0].start_at) !== localDate(proposal.start_at)) {
    return 'Your cart is for another day.'
  }
  return ''
}

export function proposalTimes(proposal) {
  const start = new Date(proposal.start_at)
  return {
    day: cartDate.format(start),
    time: cycleTime.formatRange(start, new Date(proposal.end_at)),
  }
}

// The cart to search around: only a live cart with holds narrows the search.
export function assistantCartId(cart) {
  return cart.items.length && !cart.expired && !cart.pending ? cart.id : undefined
}

const MAX_SAVED_MESSAGES = 30
const emptyConversation = { open: false, messages: [], previousIntent: null }

// The chat survives page loads within the browser tab (the app reloads on navigation).
export function loadConversation(storage, key) {
  try {
    const saved = JSON.parse(storage.getItem(key))
    if (!saved || !Array.isArray(saved.messages)) return emptyConversation
    return {
      open: saved.open === true,
      messages: saved.messages.filter((message) => typeof message?.text === 'string'),
      previousIntent: saved.previousIntent ?? null,
    }
  } catch {
    return emptyConversation
  }
}

export function saveConversation(storage, key, { open, messages, previousIntent }) {
  try {
    storage.setItem(key, JSON.stringify({ open, messages: messages.slice(-MAX_SAVED_MESSAGES), previousIntent }))
  } catch {
    // Without storage the chat just starts fresh on the next page.
  }
}
