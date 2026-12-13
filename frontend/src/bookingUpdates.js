const updatedEvent = 'tumble:booking-updated'
const updatedKey = 'tumble-booking-updated'
const refreshInterval = 5000

export function notifyBookingUpdate() {
  window.dispatchEvent(new Event(updatedEvent))
  try {
    window.localStorage.setItem(updatedKey, Date.now() + '-' + Math.random())
  } catch {
    // Other tabs still refresh on their next poll if storage is unavailable.
  }
}

// Manager account and building changes only need to sync across tabs and
// when returning to the app. Machine and booking data also poll below.
export function subscribeToExternalUpdates(refresh) {
  function refreshStoredUpdate(event) {
    if (event.key === updatedKey) refresh()
  }

  function refreshRestoredPage(event) {
    if (event.persisted) refresh()
  }

  window.addEventListener('storage', refreshStoredUpdate)
  window.addEventListener('focus', refresh)
  window.addEventListener('pageshow', refreshRestoredPage)
  return () => {
    window.removeEventListener('storage', refreshStoredUpdate)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pageshow', refreshRestoredPage)
  }
}

export function subscribeToBookingUpdates(refresh, intervalMs = refreshInterval) {
  let active = true
  let refreshing = false
  let queued = false

  async function refreshVisible() {
    if (!active || document.hidden) return
    if (refreshing) {
      queued = true
      return
    }

    refreshing = true
    try {
      await refresh()
    } finally {
      refreshing = false
      if (queued) {
        queued = false
        void refreshVisible()
      }
    }
  }

  const unsubscribe = subscribeToExternalUpdates(refreshVisible)
  window.addEventListener(updatedEvent, refreshVisible)
  document.addEventListener('visibilitychange', refreshVisible)
  const interval = window.setInterval(refreshVisible, intervalMs)

  return () => {
    active = false
    window.removeEventListener(updatedEvent, refreshVisible)
    unsubscribe()
    document.removeEventListener('visibilitychange', refreshVisible)
    window.clearInterval(interval)
  }
}
