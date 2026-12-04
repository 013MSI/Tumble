import { useEffect, useState } from 'react'
import { getBuildings, homePathFor, saveUser, signup } from './api'

const ROLES = [
  { value: 'tenant', label: 'Resident' },
  { value: 'manager', label: 'Manager' },
]

function Signup() {
  const [role, setRole] = useState('tenant')
  const [buildings, setBuildings] = useState([])
  const [buildingsError, setBuildingsError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    getBuildings()
      .then(setBuildings)
      .catch(() => setBuildingsError('Could not load buildings. Is the backend running?'))
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)

    const details = {
      role,
      name: form.get('fullName'),
      email: form.get('email'),
      password: form.get('password'),
    }
    if (role === 'tenant') {
      details.building_id = Number(form.get('building'))
    } else {
      details.building = {
        name: form.get('buildingName'),
        address: form.get('buildingAddress'),
      }
    }

    setSubmitting(true)
    setMessage('')
    try {
      const user = await signup(details)
      saveUser(user)
      window.location.assign(homePathFor(user))
    } catch (error) {
      setMessage(error.message)
      setSubmitting(false)
    }
  }

  const isManager = role === 'manager'

  return (
    <main className="signup-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">{isManager ? 'MANAGER' : 'RESIDENT'}</span>
      </header>

      <section className="signup-intro">
        <h1>Laundry, sorted.</h1>
        <p>
          {isManager
            ? 'Register your building and start managing its laundry room.'
            : 'Create an account for your building.'}
        </p>
      </section>

      <form className="signup-form" onSubmit={handleSubmit}>
        <fieldset className="role-field">
          <legend>I am a</legend>
          <div className="role-toggle">
          {ROLES.map((option) => (
            <label
              key={option.value}
              className={role === option.value ? 'role-option selected' : 'role-option'}
            >
              <input
                type="radio"
                name="role"
                value={option.value}
                checked={role === option.value}
                onChange={() => setRole(option.value)}
              />
              {option.label}
            </label>
          ))}
          </div>
        </fieldset>

        <div className="form-field">
          <label htmlFor="fullName">Full name</label>
          <input
            id="fullName"
            name="fullName"
            type="text"
            placeholder="Alex Morgan"
            autoComplete="name"
            maxLength={100}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            placeholder="alex@email.com"
            autoComplete="email"
            maxLength={255}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            placeholder="At least 8 characters"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </div>

        {isManager ? (
          <>
            <div className="form-field">
              <label htmlFor="buildingName">Building name</label>
              <input
                id="buildingName"
                name="buildingName"
                type="text"
                placeholder="Maple House"
                maxLength={100}
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="buildingAddress">Building address</label>
              <input
                id="buildingAddress"
                name="buildingAddress"
                type="text"
                placeholder="24 Maple St, Portland, OR"
                autoComplete="street-address"
                maxLength={255}
                required
              />
            </div>
          </>
        ) : (
          <div className="form-field">
            <label htmlFor="building">Building</label>
            <div className="select-wrapper">
              <select id="building" name="building" defaultValue="" required>
                <option value="" disabled>
                  Select your building
                </option>
                {buildings.map((building) => (
                  <option key={building.building_id} value={building.building_id}>
                    {building.name} · {building.address}
                  </option>
                ))}
              </select>
            </div>
            {buildingsError && <p className="field-error">{buildingsError}</p>}
          </div>
        )}

        <button className="create-button" type="submit" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <p className="login-prompt">
        Already have an account?
        <a href="/login">Log in</a>
      </p>

      {message && <p className="form-message" role="alert">{message}</p>}

      <footer className="signup-footer">
        Shared machines. A little less life admin.
      </footer>
    </main>
  )
}

export default Signup
