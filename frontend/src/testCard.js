export const prefilledTestCard = {
  number: '4242 4242 4242 4242',
  expiry: '12 / 34',
  cvc: '123',
  name: 'Alex Morgan',
}

// Public test numbers from https://docs.stripe.com/testing. This checkout uses them locally.
export const testCards = [
  { id: 'visa', brand: 'visa', label: 'Visa', number: '4242424242424242', cvcLength: 3 },
  { id: 'mastercard', brand: 'mastercard', label: 'Mastercard', number: '5555555555554444', cvcLength: 3 },
  { id: 'amex', brand: 'amex', label: 'Amex', number: '378282246310005', cvcLength: 4 },
  { id: 'declined', brand: 'visa', label: 'Test decline', number: '4000000000000002', cvcLength: 3 },
]

// Local HTTP demos use a choice ID only, with no fields for entering card details.
export function initialTestCard(protocol) {
  return protocol === 'https:' ? prefilledTestCard : { choice: testCards[0].id }
}

export function validateTestCard(card, today = new Date()) {
  if ('choice' in card) {
    if (!testCards.some(option => option.id === card.choice)) return { choice: 'Choose a test card.' }
    return card.choice === 'declined' ? { choice: 'This test card was declined. Choose another card.' } : {}
  }

  const errors = {}
  const number = card.number.replace(/[\s-]/g, '')
  const match = testCards.find(option => option.number === number)
  const cvcLength = match?.cvcLength
  if (match?.id === 'declined') {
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
