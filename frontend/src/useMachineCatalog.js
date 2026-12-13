import { useEffect, useState } from 'react'
import { getMachineCatalog } from './api'
import { bookingDates, bookingStarts } from './bookingTimes'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { dryerStarts, useCart } from './cart'

export function useMachineCatalog() {
  const { items } = useCart()
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let mounted = true
    let requestId = 0
    async function refresh() {
      const id = ++requestId
      // Open-slot counts cover the next three days. The Book page checks any day.
      const dates = bookingDates().slice(0, 3)
      try {
        const next = await getMachineCatalog(bookingStarts(dates), dryerStarts(items))
        if (mounted && id === requestId) {
          setCatalog(next)
          setError(null)
        }
      } catch (failure) {
        if (mounted && id === requestId) {
          if (failure.status === 401) setCatalog(null)
          setError(failure)
        }
      }
    }
    void refresh()
    const unsubscribe = subscribeToBookingUpdates(refresh)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [items, version])

  return { catalog, error, retry: () => setVersion((previous) => previous + 1) }
}
