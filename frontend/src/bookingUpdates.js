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

export function subscribeToBookingUpdates(refresh) {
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

  function refreshStoredUpdate(event) {
    if (event.key === updatedKey) refreshVisible()
  }

  function refreshRestoredPage(event) {
    if (event.persisted) refreshVisible()
  }

  window.addEventListener(updatedEvent, refreshVisible)
  window.addEventListener('storage', refreshStoredUpdate)
  window.addEventListener('focus', refreshVisible)
  window.addEventListener('pageshow', refreshRestoredPage)
  document.addEventListener('visibilitychange', refreshVisible)
  const interval = window.setInterval(refreshVisible, refreshInterval)

  return () => {
    active = false
    window.removeEventListener(updatedEvent, refreshVisible)
    window.removeEventListener('storage', refreshStoredUpdate)
    window.removeEventListener('focus', refreshVisible)
    window.removeEventListener('pageshow', refreshRestoredPage)
    document.removeEventListener('visibilitychange', refreshVisible)
    window.clearInterval(interval)
  }
}
