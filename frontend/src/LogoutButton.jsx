
import { useRef, useState } from 'react'
import { logout, removeFromCart } from './api'
import { cartStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { useUser } from './UserContext'

function LogoutButton({ className = '' }) {
  const { user } = useUser()
  const dialogRef = useRef(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')

  async function confirmLogout() {
    setLoggingOut(true)
    setError('')

    try {
      if (user?.role === 'tenant') {
        const key = cartStorageKey(user.id)
        const cart = readCheckout(key)
        if (cart?.cart_id) {
          // A failed release must not keep the resident signed in. Holds also expire on the server.
          await removeFromCart(user.id, cart.cart_id).catch(() => {})
          saveCheckout(key, null)
        }
      }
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
