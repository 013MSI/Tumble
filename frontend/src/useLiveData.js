import { useEffect, useState } from 'react'
import { subscribeToBookingUpdates } from './bookingUpdates'

// Use a stable query (an ID or filter state). A new query must never show
// the previous building's figures, even while the first request is pending.
export function useLiveData(load, query, subscribe = subscribeToBookingUpdates) {
  const [response, setResponse] = useState(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    // Hidden views can pass a null loader to suspend fetching and polling.
    if (!load) return
    let current = 0
    async function fetchLatest() {
      const id = ++current
      try {
        const data = await load(query)
        if (id === current) setResponse({ query, data })
      } catch (error) {
        if (id !== current) return
        const denied = error.status === 401 || error.status === 403
        setResponse(last => ({
          query,
          data: !denied && last && last.query === query ? last.data : null,
          error,
        }))
      }
    }

    void fetchLatest()
    const unsubscribe = subscribe(fetchLatest)
    return () => {
      current++
      unsubscribe()
    }
  }, [load, query, version, subscribe])

  const { data = null, error = null } = response && response.query === query ? response : {}
  return { data, error, refresh: () => setVersion(n => n + 1) }
}
