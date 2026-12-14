import { useCallback, useEffect, useRef, useState } from 'react'
import { checkInBooking, getCurrentBookings } from './api'
import { PHASE_LABELS, canCancelBooking, currentBookingCards, formatDuration, getPhase } from './bookingPhase'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { BUILDING_TIME_ZONE } from './buildingTime'
import CancelBookingDialog from './CancelBookingDialog'
import { machineLabel } from './cart'
import ReportProblemDialog from './ReportProblemDialog'
import './CurrentBookings.css'

const dateFormat = { weekday: 'short', month: 'short', day: 'numeric', timeZone: BUILDING_TIME_ZONE }
const timeFormat = { hour: 'numeric', minute: '2-digit', timeZone: BUILDING_TIME_ZONE }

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
  // The booking in the cancel dialog, in a list because the dialog can also cancel a whole checkout.
  const [cancelling, setCancelling] = useState(null)
  const [notice, setNotice] = useState('')
  const cancelTrigger = useRef(null)
  const noticeLine = useRef(null)
  // The machine in the report dialog. A machine can break while the resident is at it, so
  // every card from check-in onward offers the same report as the Machines page.
  const [reporting, setReporting] = useState(null)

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

  // The booking card can arrive after the browser has followed a bell link.
  const loaded = Boolean(data)
  useEffect(() => {
    if (!loaded || !/^#booking-[1-9]\d*$/.test(window.location.hash)) return
    const card = document.getElementById(window.location.hash.slice(1))
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'center' })
  }, [loaded])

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

  // The cancelled card and its button are gone, so move focus to the result.
  useEffect(() => {
    if (notice && !cancelling) noticeLine.current?.focus()
  }, [notice, cancelling])

  function openCancellation(booking, trigger) {
    cancelTrigger.current = trigger
    setNotice('')
    setCancelling([booking])
  }

  function closeCancellation(changed) {
    setCancelling(null)
    if (changed) {
      setNotice('Your bookings changed. Review the updated reservations before cancelling.')
      void load()
    }
    cancelTrigger.current?.focus()
  }

  function finishCancellation(updated, message) {
    // Ignore a poll that began before the cancellation; it would bring the card back.
    latestRequest.current += 1
    const ids = new Set(updated.map((booking) => booking.booking_id))
    setData((current) => ({
      ...current,
      bookings: current.bookings.filter((booking) => !ids.has(booking.booking_id)),
    }))
    setNotice(message)
  }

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
  const cards = currentBookingCards(data.bookings, serverNow)

  return (
    <section className="current-bookings" aria-labelledby="current-bookings-title">
      <h2 id="current-bookings-title">Current bookings</h2>

      {loadError && (
        <p className="current-bookings-message" role="alert">
          {loadError}
        </p>
      )}

      {notice && (
        <p ref={noticeLine} className="settings-message current-bookings-notice" role="status" tabIndex={-1}>
          {notice}
        </p>
      )}

      {cards.length === 0 ? (
        <p className="current-bookings-empty">You have no upcoming bookings.</p>
      ) : (
        <div className="current-bookings-list">
          {cards.map(({ booking, state }) => {
            const start = new Date(booking.start_at)
            const opensAt = new Date(booking.check_in_opens_at)
            const machineName = machineLabel(booking)
            const cancelButton = canCancelBooking(booking, serverNow) && (
              <button
                type="button"
                className="current-booking-cancel"
                aria-label={`Cancel ${machineName}, ${start.toLocaleDateString('en-US', dateFormat)} at ${start.toLocaleTimeString('en-US', timeFormat)}`}
                onClick={(event) => openCancellation(booking, event.currentTarget)}
              >
                Cancel
              </button>
            )

            return (
              <article className="current-booking-card" key={booking.booking_id}
                id={'booking-' + booking.booking_id} tabIndex={-1}>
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
                  <div className="current-booking-upcoming">
                    <p className="current-booking-note">
                      Check-in opens at {opensAt.toLocaleTimeString('en-US', timeFormat)}
                    </p>
                    {cancelButton}
                  </div>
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
                    {cancelButton}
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

                {state.phase !== 'upcoming' && (
                  <button
                    type="button"
                    className="machine-report current-booking-report"
                    aria-haspopup="dialog"
                    aria-label={`Report a problem with ${machineName}`}
                    onClick={() => setReporting(booking)}
                  >
                    Report a problem
                  </button>
                )}
              </article>
            )
          })}
        </div>
      )}

      {reporting && (
        <ReportProblemDialog key={reporting.booking_id} machine={reporting} onClose={() => setReporting(null)} />
      )}

      {cancelling && (
        <CancelBookingDialog
          bookings={cancelling}
          scope="booking"
          keepNote={cards.some(({ booking, state }) =>
            state.phase !== 'completed' && booking.booking_id !== cancelling[0].booking_id
          ) && 'Only this booking is cancelled. Your other bookings stay booked.'}
          changed={!cards.some(({ booking }) =>
            canCancelBooking(booking, serverNow) && booking.booking_id === cancelling[0].booking_id
          )}
          onCancelled={finishCancellation}
          onClose={closeCancellation}
        />
      )}
    </section>
  )
}

export default CurrentBookings
