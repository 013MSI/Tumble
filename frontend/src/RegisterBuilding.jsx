
import { useState } from 'react'
import ManagerLayout from './ManagerLayout'

function RegisterBuilding() {
  const [message, setMessage] = useState('')

  function handleSubmit(event) {
    event.preventDefault()

    // Registration will be connected to the backend later.
    setMessage(
      'Frontend preview only. Building registration is not connected to the backend yet.'
    )
  }

  function handleReset() {
    setMessage('')
  }

  return (
    <ManagerLayout section="Buildings">
      <section className="manager-page-heading">
        <h1>Register a building</h1>
        <p>
          Set up the address residents will use to find their laundry room.
        </p>
      </section>

      <div className="manager-registration-grid">
        <section className="manager-form-panel">
          <h2>Building details</h2>
          <p className="manager-form-description">
            Start with the basics. You can add machines next.
          </p>

          <form
            className="manager-building-form"
            onSubmit={handleSubmit}
            onReset={handleReset}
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
              >
                Register building
              </button>

              <button
                type="reset"
                className="manager-secondary-button"
              >
                Cancel
              </button>
            </div>

            {message && (
              <p
                className="manager-form-message"
                role="status"
              >
                {message}
              </p>
            )}
          </form>
        </section>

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
