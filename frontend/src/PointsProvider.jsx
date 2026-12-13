import { getTumblePoints } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { PointsContext } from './PointsContext'
import { useLiveData } from './useLiveData'
import { useUser } from './UserContext'

// Keep the profile and checkout in sync. Booking changes refresh immediately.
// A slower poll catches completed cycles and refunds from another device.
function subscribeToPoints(refresh) {
  return subscribeToBookingUpdates(refresh, 30000)
}

export default function PointsProvider({ children }) {
  const { user } = useUser()
  const { data: wallet, error, refresh } = useLiveData(getTumblePoints, user.id, subscribeToPoints)

  return (
    <PointsContext.Provider value={{ wallet, error, refresh }}>
      {children}
    </PointsContext.Provider>
  )
}
