import { useEffect, useState } from 'react'
import { getBuildings, homePathFor, signup } from './api'
import AuthLink from './AuthLink'

const ROLES = [
  { value: 'tenant', label: 'Resident' },
  { value: 'manager', label: 'Manager' },
]

function Signup({ onNavigate }) {
  const [role, setRole] = useState('tenant')
  const [buildings, setBuildings] = useState([])
  const [buildingsError, setBuildingsError] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    getBuildings()
      .then(setBuildings)
      .catch((error) => setBuildingsError(error.message))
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
      window.location.assign(homePathFor(user))
    } catch (error) {
      setMessage(error.message)
      setSubmitting(false)
    }
  }

  const isManager = role === 'manager'

  return (
    <main className="signup-page auth-page">
      <div className="auth-brand">
        <section className="signup-intro">
          <div className="auth-lockup">
            <img src="/tumble-logo.png" className="auth-symbol" width="100" height="100" alt="" />
            <h1 className="auth-wordmark">Tumble</h1>
          </div>
          <p key={role}>
            {isManager
              ? 'Register your building and start managing its laundry room.'
              : 'Create an account for your building.'}
          </p>
        </section>

        <footer className="signup-footer">
          Shared machines. A little less life admin.
        </footer>
      </div>

      <div className="auth-panel">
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

        <div className="role-fields" key={role}>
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
        </div>

        <button className="create-button" type="submit" disabled={submitting}>
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <p className="login-prompt">
        Already have an account?
        <AuthLink to="/login" onNavigate={onNavigate}>Log in</AuthLink>
      </p>

      {message && <p className="form-message" role="alert">{message}</p>}
      </div>
    </main>
  )
}

export default Signup
