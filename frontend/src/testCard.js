export const prefilledTestCard = {
  number: '4242 4242 4242 4242',
  expiry: '12 / 34',
  cvc: '123',
  name: 'Alex Morgan',
}

export const cardBrands = { visa: 'Visa', mastercard: 'Mastercard', amex: 'Amex' }

// Public test numbers from https://docs.stripe.com/testing. Only the HTTPS
// one-time form uses these. Saved cards never contain a full number or CVC.
const declinedNumber = '4000000000000002'
const securityCodeLengths = new Map([
  ['4242424242424242', 3],
  ['5555555555554444', 3],
  ['378282246310005', 4],
  [declinedNumber, 3],
])

export function checkoutCard(cards, selectedId, protocol) {
  if (!cards) return null
  if (protocol === 'https:' && (selectedId === 'manual' || !cards.length)) return { manual: true }
  if (!cards.length) return { demo: true }
  return cards.find(card => card.card_id === selectedId) ?? cards[0]
}

export function cardLabel(card) {
  return cardBrands[card.brand] + ' •••• ' + card.last_four
}

export function isDeclineCard(card) {
  return card.brand === 'visa' && card.last_four === declinedNumber.slice(-4)
}

export function validateCardLabel({ brand, last_four, nickname }) {
  if (!Object.hasOwn(cardBrands, brand)) return 'Choose a card brand.'
  if (typeof last_four !== 'string' || !/^[0-9]{4}$/.test(last_four)) return 'Enter four test digits.'
  if (nickname.trim().length > 30 || nickname.replace(/\D/g, '').length > 4) {
    return 'Use a nickname with up to 30 characters and no more than four digits.'
  }
  return ''
}

export function validateTestCard(card, today = new Date()) {
  const errors = {}
  const number = card.number.replace(/[\s-]/g, '')
  const cvcLength = securityCodeLengths.get(number)
  if (number === declinedNumber) {
    errors.number = 'This test card was declined. Enter a different test card number.'
  } else if (!cvcLength) {
    errors.number = 'Enter a supported test card number.'
  }

  const expiry = card.expiry.trim().match(/^(\d{2})(?:\s*\/\s*)?(\d{2})$/)
  const month = Number(expiry?.[1])
  const year = 2000 + Number(expiry?.[2])
  if (!expiry || month < 1 || month > 12) {
    errors.expiry = 'Enter an expiration date in MM / YY format.'
  } else if (year * 12 + month < today.getFullYear() * 12 + today.getMonth() + 1) {
    errors.expiry = 'This card has expired. Enter a current or future month.'
  }

  const cvc = card.cvc.trim()
  if (!/^\d{3,4}$/.test(cvc) || (cvcLength && cvc.length !== cvcLength)) {
    errors.cvc = cvcLength
      ? 'Enter a ' + cvcLength + '-digit security code.'
      : 'Enter a 3- or 4-digit security code.'
  }

  if (!/\p{L}/u.test(card.name)) errors.name = 'Enter the name on the card.'
  return errors
}
