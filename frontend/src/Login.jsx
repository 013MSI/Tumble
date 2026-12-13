import { useState } from 'react'
import { homePathFor, login } from './api'
import AuthLink from './AuthLink'
import { rememberWasherLogin } from './washerIntro'

function Login({ serverError = '', onNavigate }) {
  const [message, setMessage] = useState(serverError)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)

    setSubmitting(true)
    setMessage('')
    try {
      // The backend works out from the email whether this is a resident or a manager.
      const user = await login(form.get('email'), form.get('password'))
      if (user.role === 'tenant') rememberWasherLogin(user.id)
      window.location.assign(homePathFor(user))
    } catch (error) {
      setMessage(error.message)
      setSubmitting(false)
    }
  }

  return (
    <main className="signup-page login-page auth-page">
      <div className="auth-brand">
        <section className="signup-intro">
          <div className="auth-lockup">
            <img src="/tumble-logo.png" className="auth-symbol" width="100" height="100" alt="" />
            <h1 className="auth-wordmark">Tumble</h1>
          </div>
        </section>
      </div>

      <div className="auth-panel">
      <form className="signup-form login-form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            placeholder="alex@email.com"
            autoComplete="email"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            name="password"
            type="password"
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
        </div>

        <button className="create-button" type="submit" disabled={submitting}>
          {submitting ? 'Logging in…' : 'Log in'}
        </button>
      </form>

      <p className="login-prompt">
        New to Tumble?
        <AuthLink to="/" onNavigate={onNavigate}>Create account</AuthLink>
      </p>

      {message && (
        <p className="form-message" role="alert">
          {message}
        </p>
      )}
      </div>
    </main>
  )
}

export default Login
