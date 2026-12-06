
import { useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { registerBuilding } from './api'

function RegisterBuilding({ embedded = false }) {
  const [message, setMessage] = useState('')

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const address = [
      data.get('streetAddress'),
      data.get('city'),
      [data.get('state'), data.get('postalCode')].join(' '),
    ].join(', ')

    setMessage('')
    setError('')
    setBusy(true)

    try {
      await registerBuilding({ name: data.get('buildingName'), address })
      form.reset()
      setMessage('Building registered successfully.')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  const buildingForm = (
    <section className={embedded ? 'manager-form-panel manager-account-register' : 'manager-form-panel'}>
      <h2>{embedded ? 'Register a Building' : 'Building details'}</h2>
      <form
        className="manager-building-form"
        onSubmit={handleSubmit}
      >
        <div className="manager-field">
          <label htmlFor="building-name">
            Building name
          </label>
          <input
            id="building-name"
            name="buildingName"
            type="text"
            placeholder="Maple House"
            maxLength={100}
            required
          />
        </div>

        <div className="manager-field">
          <label htmlFor="building-address">
            Street address
          </label>
          <input
            id="building-address"
            name="streetAddress"
            type="text"
            placeholder="24 Maple Street"
            required
          />
        </div>

        <div className="manager-form-row">
          <div className="manager-field">
            <label htmlFor="building-city">
              City
            </label>
            <input
              id="building-city"
              name="city"
              type="text"
              placeholder="Portland"
              required
            />
          </div>

          <div className="manager-field">
            <label htmlFor="building-state">
              State / region
            </label>
            <input
              id="building-state"
              name="state"
              type="text"
              placeholder="Oregon"
              required
            />
          </div>
        </div>

        <div className="manager-form-row">
          <div className="manager-field">
            <label htmlFor="building-postal">
              Postal code
            </label>
            <input
              id="building-postal"
              name="postalCode"
              type="text"
              placeholder="97205"
              required
            />
          </div>
        </div>

        <div className="manager-form-actions">
          <button
            type="submit"
            className="manager-primary-button"
            disabled={busy}
          >
            {busy ? 'Please wait...' : 'Register building'}
          </button>
        </div>

        {message && (
          <p className="manager-form-message" role="status">{message}</p>
        )}
        {error && (
          <p className="manager-form-message" role="alert">{error}</p>
        )}
      </form>
    </section>
  )

  if (embedded) {
    return buildingForm
  }

  return (
    <ManagerLayout section="Buildings">
      <section className="manager-page-heading">
        <h1>Register a building</h1>
      </section>

      <div className="manager-registration-grid">
        {buildingForm}

        <aside className="manager-setup-panel">
          <h2>A simple setup</h2>

          <div className="manager-setup-steps">
            <div className="manager-setup-step">
              <span className="manager-step-number">
                01
              </span>

              <div>
                <h3>Register your building</h3>
                <p>Give your residents a shared home.</p>
              </div>
            </div>

            <div className="manager-setup-step">
              <span className="manager-step-number">
                02
              </span>

              <div>
                <h3>Add your machines</h3>
                <p>Set cycle times and pricing.</p>
              </div>
            </div>

            <div className="manager-setup-step">
              <span className="manager-step-number">
                03
              </span>

              <div>
                <h3>Open for bookings</h3>
                <p>Residents choose and pay for a slot.</p>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <p className="manager-page-footnote">
        Building information is visible to residents during sign up.
      </p>
    </ManagerLayout>
  )
}

export default RegisterBuilding
