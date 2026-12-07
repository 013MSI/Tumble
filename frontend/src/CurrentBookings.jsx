import { useCallback, useEffect, useRef, useState } from 'react'
import { checkInBooking, getCurrentBookings } from './api'
import { PHASE_LABELS, formatDuration, getPhase } from './bookingPhase'
import { subscribeToBookingUpdates } from './bookingUpdates'
import './CurrentBookings.css'

const dateFormat = { weekday: 'short', month: 'short', day: 'numeric' }
const timeFormat = { hour: 'numeric', minute: '2-digit' }

function CurrentBookings() {
  // bookings from the server, the gap between the server's clock and this browser's, and the
  // phase each booking was in when it was fetched (to notice when time moves it to a new one).
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState('')
  const lastLoad = useRef(0)

  const load = useCallback(() => {
    lastLoad.current = Date.now()
    return getCurrentBookings()
      .then((result) => {
        const offsetMs = Date.parse(result.server_time) - Date.now()
        const serverNow = Date.now() + offsetMs
        setData({
          bookings: result.bookings,
          offsetMs,
          loadedPhases: Object.fromEntries(
            result.bookings.map((booking) => [booking.booking_id, getPhase(booking, serverNow).phase])
          ),
        })
        setLoadError('')
      })
      .catch((error) => setLoadError(error.message || 'Unable to load your bookings.'))
  }, [])

  useEffect(() => {
    load()
    // Also reload when another tab or page books or cancels, and every few seconds (see bookingUpdates.js).
    return subscribeToBookingUpdates(load)
  }, [load])

  // Tick once a second so countdowns move and windows open and close without a refresh.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // When time moves a booking to a new phase, ask the server. It records forfeits and completions
  // and says whether check-in is allowed, so what is on screen matches what is saved.
  useEffect(() => {
    if (!data) return
    const serverNow = now + data.offsetMs
    const changed = data.bookings.some(
      (booking) => getPhase(booking, serverNow).phase !== data.loadedPhases[booking.booking_id]
    )
    if (changed && Date.now() - lastLoad.current > 2000) load()
  }, [now, data, load])

  async function handleCheckIn(bookingId) {
    setBusyId(bookingId)
    setActionError('')
    try {
      await checkInBooking(bookingId)
    } catch (error) {
      setActionError(error.message || 'Could not check in.')
    }
    await load()
    setBusyId(null)
  }

  if (!data) {
    return (
      <section className="current-bookings" aria-labelledby="current-bookings-title">
        <h2 id="current-bookings-title">Current bookings</h2>
        {loadError ? (
          <div className="current-bookings-message" role="alert">
            <p>{loadError}</p>
            <button type="button" className="current-bookings-retry" onClick={load}>
              Try again
            </button>
          </div>
        ) : (
          <p className="current-bookings-empty" role="status">
            Loading your bookings...
          </p>
        )}
      </section>
    )
  }

  const serverNow = now + data.offsetMs

  return (
    <section className="current-bookings" aria-labelledby="current-bookings-title">
      <h2 id="current-bookings-title">Current bookings</h2>

      {actionError && (
        <p className="current-bookings-message" role="alert">
          {actionError}
        </p>
      )}
      {loadError && (
        <p className="current-bookings-message" role="alert">
          {loadError}
        </p>
      )}

      {data.bookings.length === 0 ? (
        <p className="current-bookings-empty">You have no upcoming bookings.</p>
      ) : (
        <div className="current-bookings-list">
          {data.bookings.map((booking) => {
            const state = getPhase(booking, serverNow)
            const start = new Date(booking.start_at)
            const opensAt = new Date(booking.check_in_opens_at)
            const machineName = `${booking.machine_type === 'dryer' ? 'Dryer' : 'Washer'} ${booking.machine_id}`

            return (
              <article className="current-booking-card" key={booking.booking_id}>
                <div className="current-booking-heading">
                  <h3>{machineName}</h3>
                  <span className={`current-booking-status ${state.phase}`}>
                    {PHASE_LABELS[state.phase]}
                  </span>
                </div>

                <p className="current-booking-date">{start.toLocaleDateString('en-US', dateFormat)}</p>
                <p className="current-booking-detail">
                  Starts {start.toLocaleTimeString('en-US', timeFormat)}
                </p>

                {state.phase === 'upcoming' && (
                  <p className="current-booking-note">
                    Check-in opens at {opensAt.toLocaleTimeString('en-US', timeFormat)}
                  </p>
                )}

                {state.phase === 'check_in_open' && (
                  <div className="current-booking-action">
                    {booking.can_check_in ? (
                      <>
                        <button
                          type="button"
                          className="create-button"
                          disabled={busyId === booking.booking_id}
                          onClick={() => handleCheckIn(booking.booking_id)}
                        >
                          {busyId === booking.booking_id ? 'Checking in...' : 'Check in'}
                        </button>
                        <p className="current-booking-note">
                          Check-in closes in {formatDuration(state.closesInMs)}
                        </p>
                      </>
                    ) : (
                      <p className="current-booking-note">
                        {booking.payment_status === 'paid'
                          ? 'Check-in is opening...'
                          : 'Payment must be confirmed before you can check in.'}
                      </p>
                    )}
                  </div>
                )}

                {state.phase === 'in_progress' && (
                  <div className="current-booking-timer" role="timer" aria-label="Cycle time remaining">
                    <span>Time remaining</span>
                    <strong>{formatDuration(state.remainingMs)}</strong>
                  </div>
                )}

                {state.phase === 'completed' && booking.checked_in_at && (
                  <div className="current-booking-timer done" role="timer" aria-label="Cycle time remaining">
                    <span>Cycle</span>
                    <strong>Completed</strong>
                  </div>
                )}

                {state.phase === 'forfeited' && (
                  <p className="current-booking-note">
                    The check-in window closed, so this booking was forfeited.
                  </p>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default CurrentBookings
