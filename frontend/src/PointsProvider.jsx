import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getTumblePoints } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { PointsContext } from './PointsContext'
import TumblePoints from './TumblePoints'
import { useLiveData } from './useLiveData'
import { useUser } from './UserContext'

// Keep the profile and checkout in sync. Booking changes refresh immediately.
// A slower poll catches completed cycles and refunds from another device.
function subscribeToPoints(refresh) {
  return subscribeToBookingUpdates(refresh, 30000)
}

const sidebar = window.matchMedia('(min-width: 900px)')
function subscribeToLayout(listener) {
  sidebar.addEventListener('change', listener)
  return () => sidebar.removeEventListener('change', listener)
}

export default function PointsProvider({ path, children }) {
  const { user } = useUser()
  const desktop = useSyncExternalStore(subscribeToLayout, () => sidebar.matches)
  const account = path === '/settings'
  const [open, setOpen] = useState(() => account && window.location.hash === '#points')
  const triggerRef = useRef(null)
  const visible = desktop || account || path === '/pay' || open
  const { data: wallet, error, refresh } = useLiveData(
    visible ? getTumblePoints : null, visible ? user.id : null, subscribeToPoints,
  )

  useEffect(() => {
    if (!account) return
    function followHash() {
      setOpen(window.location.hash === '#points')
    }
    window.addEventListener('hashchange', followHash)
    return () => window.removeEventListener('hashchange', followHash)
  }, [account])

  function showPoints() {
    setOpen(true)
    if (wallet) refresh()
  }

  function closePoints() {
    setOpen(false)
    if (account && window.location.hash === '#points') {
      window.history.replaceState(window.history.state, '', path + window.location.search)
    }
    triggerRef.current?.focus({ preventScroll: true })
  }

  return (
    <PointsContext.Provider value={{ wallet, error, desktop, open, showPoints, triggerRef }}>
      {children}
      {open && <TumblePoints wallet={wallet} error={error} refresh={refresh} onClose={closePoints} />}
    </PointsContext.Provider>
  )
}
