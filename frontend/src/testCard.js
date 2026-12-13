export const prefilledTestCard = {
  number: '4242 4242 4242 4242',
  expiry: '12 / 34',
  cvc: '123',
  name: 'Alex Morgan',
}

// Public test numbers from https://docs.stripe.com/testing. This checkout uses them locally.
const declinedNumber = '4000000000000002'
const securityCodeLengths = new Map([
  ['4242424242424242', 3],
  ['5555555555554444', 3],
  ['378282246310005', 4],
  [declinedNumber, 3],
])

// Allow incomplete values while typing. A full check runs on blur and on Pay.
export function invalidCardEdit(field, value) {
  if (field === 'number') return /[^\d\s-]/.test(value) || value.replace(/\D/g, '').length > 16
  if (field === 'expiry') return /[^\d\s/]/.test(value) || value.replace(/\D/g, '').length > 4 || /\/.*\//.test(value)
  if (field === 'cvc') return /\D/.test(value) || value.length > 4
  return false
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
