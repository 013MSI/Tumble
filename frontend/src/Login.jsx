
import { useState } from 'react'

function Login() {
  const [message, setMessage] = useState('')

  function handleSubmit(event) {
    event.preventDefault()
    setMessage('Login will be connected to the backend in a separate task.')
  }

  return (
    <main className="signup-page login-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="signup-intro">
        <h1>Welcome back.</h1>
        <p>Your next laundry day starts here.</p>
      </section>

      <form className="signup-form login-form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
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
            type="password"
            placeholder="Enter your password"
            autoComplete="current-password"
            required
          />
        </div>

        <button className="create-button" type="submit">
          Log in
        </button>
      </form>

      <p className="login-prompt">
        New to Tumble?
        <a href="/">Create account</a>
      </p>

      {message && (
        <p className="form-message" role="status">
          {message}
        </p>
      )}

      <section className="login-benefit">
        <h2>One building. One shared schedule.</h2>
        <p>Book a slot and skip the laundry-room queue.</p>
      </section>
    </main>
  )
}

export default Login
