import { useEffect, useRef, useState } from 'react'
import { machineLabel } from './cart'
import { expiredMessage } from './cartExpiry'

// Shown on any resident page as soon as the 5-minute hold runs out. The
// resident can try to hold the same times again, or let them go.
function CartExpiredDialog({ items, onRenew, onClear }) {
  const dialogRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog.open) dialog.showModal()
  }, [])

  async function renew() {
    setBusy(true)
    setError('')
    try {
      await onRenew()
    } catch (failure) {
      setError(failure.message || 'Those times could not be held. Try again.')
      setBusy(false)
    }
  }

  // Escape counts as "Not now".
  function cancel(event) {
    event.preventDefault()
    if (!busy) onClear()
  }

  return (
    <dialog ref={dialogRef} className="logout-dialog cart-expired-dialog"
      aria-labelledby="cart-expired-title" aria-describedby="cart-expired-text" onCancel={cancel}>
      <h2 id="cart-expired-title">Your cart expired</h2>
      <p id="cart-expired-text">{expiredMessage(items.map(machineLabel))}</p>
      {error && <p className="logout-error" role="alert">{error}</p>}
      <div className="cart-expired-actions">
        <button type="button" className="manager-primary-button" disabled={busy} onClick={renew}>
          {busy ? 'Checking…' : 'Check availability again'}
        </button>
        <button type="button" className="manager-secondary-button" disabled={busy} onClick={onClear}>
          Not now
        </button>
      </div>
    </dialog>
  )
}

export default CartExpiredDialog
