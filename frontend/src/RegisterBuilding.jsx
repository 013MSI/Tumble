
import { useEffect, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { useUser } from './UserContext'
import {
  getManagerBuildings,
  registerBuilding,
  switchBuilding,
  removeBuilding,
  getMe,
} from './api'

function RegisterBuilding() {
  const { user, setUser } = useUser()
  const [buildings, setBuildings] = useState([])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getManagerBuildings()
      .then(setBuildings)
      .catch((error) => setError(error.message))
      .finally(() => setLoading(false))
  }, [])

  async function refreshBuildings() {
    const updated = await getManagerBuildings()
    setBuildings(updated)
    setUser(await getMe())
  }

  async function handleSubmit(event) {
    event.preventDefault()

    const form = event.currentTarget
    const data = new FormData(form)

    const name = data.get('buildingName')
    const address = [
      data.get('streetAddress'),
      data.get('city'),
      data.get('state'),
      data.get('postalCode'),
    ].join(', ')

    setMessage('')
    setError('')
    setBusy(true)

    try {
      await registerBuilding({ name, address })
      await refreshBuildings()
      form.reset()
      setMessage('Building registered successfully.')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleSwitch(buildingId) {
    setMessage('')
    setError('')
    setBusy(true)

    try {
      await switchBuilding(buildingId)
      await refreshBuildings()
      setMessage('Building switched successfully.')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(buildingId) {
    if (!window.confirm('Remove this building from your account?')) {
      return
    }

    setMessage('')
    setError('')
    setBusy(true)

    try {
      await removeBuilding(buildingId)
      await refreshBuildings()
      setMessage('Building removed successfully.')
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  function handleReset() {
    setMessage('')
    setError('')
  }

  return (
    <ManagerLayout section="Buildings">
      <section className="manager-page-heading">
        <h1>Manage buildings</h1>
        <p>
          Register and manage the buildings associated with your account.
        </p>
      </section>

      <section className="manager-form-panel">
        <h2>Your buildings</h2>

        {loading && <p>Loading buildings...</p>}

        {!loading && !error && buildings.length === 0 && (
          <p>No buildings registered.</p>
        )}

        {buildings.map((building) => (
          <div
            key={building.building_id}
            className="manager-setup-step"
          >
            <div>
              <h3>
                {building.name}
                {building.building_id === user?.building_id && ' (Active)'}
              </h3>
              <p>{building.address}</p>

              <div className="manager-form-actions">
                <button
                  type="button"
                  className="manager-primary-button"
                  disabled={
                    busy || building.building_id === user?.building_id
                  }
                  onClick={() => handleSwitch(building.building_id)}
                >
                  Select building
                </button>

                <button
                  type="button"
                  className="manager-secondary-button"
                  disabled={busy || buildings.length === 1}
                  onClick={() => handleRemove(building.building_id)}
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        ))}
      </section>

      {message && (
        <p className="manager-form-message" role="status">
          {message}
        </p>
      )}

      {error && (
        <p className="manager-form-message" role="alert">
          {error}
        </p>
      )}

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

              <button
                type="reset"
                className="manager-secondary-button"
                disabled={busy}
              >
                Cancel
              </button>
            </div>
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
