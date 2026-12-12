import { getManagerBuildings } from './api'
import { subscribeToExternalUpdates } from './bookingUpdates'
import { useLiveData } from './useLiveData'

export function useManagerBuildings() {
  const { data, error, refresh } = useLiveData(getManagerBuildings, null, subscribeToExternalUpdates)
  return { buildings: data, error: error?.message, refresh }
}
