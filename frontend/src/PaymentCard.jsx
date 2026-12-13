import { rejectCardField } from './cardFeedback'
import { invalidCardEdit, validateTestCard } from './testCard'

const fields = [
  { key: 'number', label: 'Card number', inputMode: 'numeric', wide: true },
  { key: 'expiry', label: 'Expiration date', inputMode: 'numeric', placeholder: 'MM / YY' },
  { key: 'cvc', label: 'Security code', inputMode: 'numeric' },
  { key: 'name', label: 'Name on card', wide: true },
]

function PaymentCard({ card, errors, onChange, onError, onSubmit, disabled }) {
  function checkField(key, input, nextCard) {
    const error = validateTestCard(nextCard)[key]
    if (error) {
      onError(key, error)
      rejectCardField(input)
    }
  }

  function edit(key, input) {
    // Keep a bad paste visible for correction so Pay can't silently use the old value.
    const value = input.value
    onChange(key, value)
    if (invalidCardEdit(key, value)) checkField(key, input, { ...card, [key]: value })
  }

  function finishEdit(key, event) {
    // Don't move the Pay button or points checkbox under the pointer before
    // the click lands. Pay checks all fields and focuses the first error.
    if (disabled || errors[key] || event.relatedTarget?.matches('button, a, input[type="checkbox"]')) return
    checkField(key, event.currentTarget, card)
  }

  return (
    <section className="payment-card-section" aria-labelledby="checkout-card-heading">
      <h2 id="checkout-card-heading">Payment</h2>
      <p id="checkout-card-note" className="payment-card-note">
        Use test card details. Payments are simulated.
      </p>

      <form
        id="checkout-card-form"
        className="payment-card-form"
        aria-labelledby="checkout-card-method"
        aria-describedby="checkout-card-note"
        autoComplete="off"
        noValidate
        onSubmit={onSubmit}
      >
        <div className="payment-card-method">
          <h3 id="checkout-card-method">Credit card</h3>
          <div className="payment-card-brands">
            <img src="/payment-brands/visa.svg" alt="Visa" width="36" height="24" />
            <img src="/payment-brands/mastercard.svg" alt="Mastercard" width="36" height="24" />
            <img src="/payment-brands/amex.svg" alt="American Express" width="36" height="24" />
          </div>
        </div>

        <div className="payment-card-fields">
          {fields.map(({ key, label, inputMode, placeholder, wide }) => {
            const id = 'checkout-card-' + key
            const error = errors[key]
            return (
              <div className={wide ? 'form-field payment-card-field-wide' : 'form-field'} key={key}>
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  type="text"
                  inputMode={inputMode}
                  placeholder={placeholder}
                  value={card[key]}
                  onChange={event => edit(key, event.currentTarget)}
                  onBlur={event => finishEdit(key, event)}
                  disabled={disabled}
                  autoComplete="off"
                  required
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? id + '-error' : undefined}
                />
                {error && <p id={id + '-error'} className="field-error">{error}</p>}
              </div>
            )
          })}
        </div>
      </form>
    </section>
  )
}

export default PaymentCard
