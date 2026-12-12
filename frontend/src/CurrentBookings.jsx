import { useCallback, useEffect, useRef, useState } from 'react'
import { checkInBooking, getCurrentBookings } from './api'
import { PHASE_LABELS, formatDuration, getPhase } from './bookingPhase'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { BUILDING_TIME_ZONE } from './buildingTime'
import { machineLabel, money } from './cart'
import './CurrentBookings.css'

const dateFormat = { weekday: 'short', month: 'short', day: 'numeric', timeZone: BUILDING_TIME_ZONE }
const timeFormat = { hour: 'numeric', minute: '2-digit', timeZone: BUILDING_TIME_ZONE }

function OutageNotice({ booking }) {
  const date = new Date(booking.start_at).toLocaleString('en-US', { ...dateFormat, ...timeFormat })
  const reason = booking.reason === 'maintenance' ? 'Machine under maintenance' : 'Machine unavailable'
  return (
    <div className="current-outage">
      <div>
        <strong>{machineLabel(booking)} booking cancelled</strong>
        <p>{date} · {reason}.{' '}
          {Number(booking.refund_amount) > 0
            ? `We refunded the full ${money.format(booking.refund_amount)}.`
            : 'You weren’t charged.'}
        </p>
      </div>
      <a href={'/history?booking=' + booking.booking_id}>View history</a>
    </div>
  )
}

function CheckInButton({ bookingId, machineName, onCheckIn }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function checkIn() {
    setBusy(true)
    setError('')
    try {
      await onCheckIn(bookingId)
    } catch (failure) {
      setError(failure.message || 'Could not check in.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="create-button"
        aria-label={`Check in to ${machineName}`}
        aria-busy={busy}
        disabled={busy}
        onClick={checkIn}
      >
        {busy ? 'Checking in…' : 'Check in'}
      </button>
      {error && <p className="current-bookings-message" role="alert">{error}</p>}
    </>
  )
}

function CurrentBookings() {
  // bookings from the server, the gap between the server's clock and this browser's, and the
  // phase each booking was in when it was fetched (to notice when time moves it to a new one).
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const lastLoad = useRef(0)
  const latestRequest = useRef(0)

  const load = useCallback(() => {
    const requestId = ++latestRequest.current
    lastLoad.current = Date.now()
    return getCurrentBookings()
      .then((result) => {
        if (requestId !== latestRequest.current) return
        const offsetMs = Date.parse(result.server_time) - Date.now()
        const serverNow = Date.now() + offsetMs
        setData({
          bookings: result.bookings,
          cancellations: result.outage_cancellations ?? [],
          offsetMs,
          loadedPhases: Object.fromEntries(
            result.bookings.map((booking) => [booking.booking_id, getPhase(booking, serverNow).phase])
          ),
        })
        setLoadError('')
      })
      .catch((error) => {
        if (requestId === latestRequest.current) setLoadError(error.message || 'Unable to load your bookings.')
      })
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
    try {
      const updated = await checkInBooking(bookingId)
      setData((current) => ({
        ...current,
        bookings: current.bookings.map((booking) => booking.booking_id === bookingId ? updated : booking),
      }))
    } finally {
      // Supersede polls that began before the check-in, including on a missed window.
      void load()
    }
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

      <div role="status">
        {data.cancellations.map(booking => <OutageNotice key={booking.booking_id} booking={booking} />)}
      </div>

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
                        <CheckInButton
                          bookingId={booking.booking_id}
                          machineName={machineName}
                          onCheckIn={handleCheckIn}
                        />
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
