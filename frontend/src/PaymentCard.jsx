import { testCards } from './testCard'

const fields = [
  { key: 'number', label: 'Card number', inputMode: 'numeric', wide: true },
  { key: 'expiry', label: 'Expiration date', inputMode: 'numeric', placeholder: 'MM / YY' },
  { key: 'cvc', label: 'Security code', inputMode: 'numeric' },
  { key: 'name', label: 'Name on card', wide: true },
]

function TestCardPicker({ choice, error, onChange, onSubmit, disabled }) {
  return (
    <form id="checkout-card-form" onSubmit={onSubmit}>
      <fieldset className="test-card-picker" disabled={disabled} aria-describedby={error ? 'test-card-error' : undefined}>
        <legend className="visually-hidden">Choose a test card</legend>
        {testCards.map(({ id, brand, label, number }) => (
          <label key={id}>
            <img src={'/payment-brands/' + brand + '.svg'} alt="" width="36" height="24" />
            <span>{label}</span>
            <span className="test-card-digits">
              <span aria-hidden="true">•••• </span>
              <span className="visually-hidden">ending in </span>
              {number.slice(-4)}
            </span>
            <input
              type="radio"
              name="test-method"
              value={id}
              checked={choice === id}
              onChange={() => onChange('choice', id)}
            />
          </label>
        ))}
      </fieldset>
      {error && <p className="field-error" id="test-card-error" role="alert">{error}</p>}
    </form>
  )
}

function PaymentCard({ card, errors, onChange, onSubmit, disabled }) {
  if ('choice' in card) {
    return (
      <section className="payment-card-section" aria-labelledby="checkout-card-heading">
        <h2 id="checkout-card-heading">Payment</h2>
        <p className="payment-card-note">Choose a test card. Payments are simulated.</p>
        <TestCardPicker choice={card.choice} error={errors.choice} onChange={onChange}
          onSubmit={onSubmit} disabled={disabled} />
      </section>
    )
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
                  onChange={(event) => onChange(key, event.target.value)}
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
