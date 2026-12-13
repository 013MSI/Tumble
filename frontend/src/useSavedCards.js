import { useMemo, useState } from 'react'
import { getSavedCards } from './api'
import { subscribeToExternalUpdates } from './bookingUpdates'
import { useLiveData } from './useLiveData'
import { useUser } from './UserContext'

export function useSavedCards(enabled = true) {
  const { user } = useUser()
  // After a change, wait for the new list before enabling Pay. A background
  // refresh on focus can keep the current list visible.
  const [version, setVersion] = useState(0)
  const query = useMemo(() => ({ residentId: user.id, version }), [user.id, version])
  const { data, error } = useLiveData(
    enabled ? getSavedCards : null, enabled ? query : null, subscribeToExternalUpdates,
  )
  return { cards: error ? null : data, error, refresh: () => setVersion(v => v + 1) }
}
