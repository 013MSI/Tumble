
import { useState } from 'react'
import './App.css'
import Login from './Login'
import Machines from './Machines'
import Book from './Book'
import Payment from './Payment'
import History from './History'
import RegisterBuilding from './RegisterBuilding'
import ManageMachines from './ManageMachines'
import Reports from './Reports'

function App() {
  const [message, setMessage] = useState('')

  function handleSubmit(event) {
    event.preventDefault()
    setMessage('Account creation will be connected to the backend in a separate task.')
  }

  if (window.location.pathname === '/login') {
  return <Login />
  }

  if (window.location.pathname === '/machines') {
  return <Machines />
  }

  if (window.location.pathname === '/book') {
  return <Book />
  }

  if (window.location.pathname === '/pay') {
  return <Payment />
  }

  if (window.location.pathname === '/history') {
  return <History />
  }

  if (window.location.pathname === '/manager/buildings') {
  return <RegisterBuilding />
  }

  if (window.location.pathname === '/manager/machines') {
  return <ManageMachines />
  }

  if (window.location.pathname === '/manager/reports') {
  return <Reports />
  }

  return (
    <main className="signup-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="signup-intro">
        <h1>Laundry, sorted.</h1>
        <p>Create an account for your building.</p>
      </section>

      <form className="signup-form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="fullName">Full name</label>
          <input
            id="fullName"
            type="text"
            placeholder="Alex Morgan"
            autoComplete="name"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            placeholder="alex@email.com"
            autoComplete="email"
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            placeholder="At least 8 characters"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor="building">Building</label>
          <div className="select-wrapper">
            <select id="building" defaultValue="" required>
              <option value="" disabled>
                Select your building
              </option>
              <option value="demo-building">Demo Building</option>
            </select>
          </div>
        </div>

        <button className="create-button" type="submit">
          Create account
        </button>
      </form>

      <p className="login-prompt">
        Already have an account?
        <a href="/login">Log in</a>
      </p>

      {message && <p className="form-message" role="status">{message}</p>}

      <footer className="signup-footer">
        Shared machines. A little less life admin.
      </footer>
    </main>
  )
}

export default App
