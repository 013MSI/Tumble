
import { useRef, useState } from 'react'
import { logout } from './api'

function LogoutButton({ className = '' }) {
  const dialogRef = useRef(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')

  async function confirmLogout() {
    setLoggingOut(true)
    setError('')

    try {
      await logout()
      window.location.assign('/login')
    } catch (err) {
      setError(err.message || 'Could not log out.')
      setLoggingOut(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => dialogRef.current?.showModal()}
      >
        Log out
      </button>

      <dialog ref={dialogRef} className="logout-dialog">
        <h2>Log out?</h2>
        <p>Are you sure you want to log out?</p>

        {error && (
          <p className="logout-error" role="alert">
            {error}
          </p>
        )}

        <div className="logout-actions">
          <button
            type="button"
            className="manager-secondary-button"
            disabled={loggingOut}
            onClick={() => dialogRef.current?.close()}
          >
            Cancel
          </button>

          <button
            type="button"
            className="manager-primary-button"
            disabled={loggingOut}
            onClick={confirmLogout}
          >
            {loggingOut ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      </dialog>
    </>
  )
}

export default LogoutButton
