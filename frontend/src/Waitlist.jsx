import { useCallback, useEffect, useRef, useState } from 'react'
import { getWaitlist, joinWaitlist, leaveWaitlist, skipWaitlistOffer } from './residentExtras'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { formatDuration } from './bookingPhase'
import { buildingFormat, dateLabelInstant } from './buildingTime'
import { cycleTime, machineLabel, money } from './cart'
import { offerTimeLeft, waitlistView } from './waitlistState'
import ManagerIcon from './ManagerIcon'
import './Waitlist.css'

const dayLabel = buildingFormat({ weekday: 'long', month: 'short', day: 'numeric' })

function WaitlistEntry({ entry, data, busy, run }) {
  const { waitlist_id: id, offer } = entry
  const [now, setNow] = useState(Date.now)
  const remaining = offer && offerTimeLeft(offer, data.server_time, data.receivedAt, Math.max(now, data.receivedAt))
  const live = remaining > 0 && Boolean(offer.offer_id)

  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live])

  // Older queues were building-wide and have no machine number or date.
  const name = entry.machine_id ? machineLabel(entry) : entry.machine_type === 'dryer' ? 'Dryers' : 'Washers'
  const label = entry.date ? name + ' · ' + dayLabel.format(dateLabelInstant(entry.date)) : name

  return (
    <div className={live ? 'waitlist-row waitlist-highlight' : 'waitlist-row'}>
      <div className="waitlist-copy">
        <strong>{label}</strong>
        {live ? (
          <p>
            {cycleTime.formatRange(new Date(offer.start_at), new Date(offer.end_at))} · {money.format(offer.amount)}
            {' · '}<span role="timer">{formatDuration(remaining)} left</span>
          </p>
        ) : (
          <p role="status">{offer ? 'This offer has expired.' :
            entry.position === 0 ? 'You’re next in line.' : `In line · ${entry.position} ahead of you`}</p>
        )}
      </div>
      <div className="waitlist-actions">
        {live ? (
          <>
            <button type="button" className="waitlist-link" disabled={busy}
              aria-label={'Skip this time and stay on the waitlist for ' + label}
              onClick={() => run(() => skipWaitlistOffer(id, offer.offer_id))}>
              Skip
            </button>
            <a className="create-button" aria-disabled={busy}
              href={busy ? undefined : '/pay?offer=' + encodeURIComponent(offer.offer_id)}>
              Review &amp; pay
            </a>
          </>
        ) : (
          <button type="button" className="waitlist-link" disabled={busy}
            aria-label={'Leave waitlist for ' + label} onClick={() => run(() => leaveWaitlist(id))}>
            Leave
          </button>
        )}
      </div>
    </div>
  )
}

// The picker shows active entries. Inside the calendar, scope both the
// invitation and the resident's existing position to the selected day.
export default function Waitlist({ machineId, date }) {
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [linked, setLinked] = useState(() => !machineId && window.location.hash === '#waitlist')
  const section = useRef(null)
  const latest = useRef(0)

  const load = useCallback(() => {
    const request = ++latest.current
    return getWaitlist(machineId, date).then((result) => {
      if (request !== latest.current) return
      setData({ ...result, receivedAt: Date.now() })
      setLoadError('')
    }).catch((failure) => {
      if (request !== latest.current) return
      if (failure.status === 401 || failure.status === 403) setData(null)
      setLoadError(failure.message || 'Could not load the waitlist.')
    })
  }, [machineId, date])

  useEffect(() => {
    void load()
    return subscribeToBookingUpdates(load)
  }, [load])

  // The bell may link here before the picker or the entries finish loading.
  useEffect(() => {
    if (machineId) return
    const changed = () => setLinked(window.location.hash === '#waitlist')
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [machineId])

  const loaded = Boolean(data || loadError)
  useEffect(() => {
    if (linked && loaded) {
      section.current?.focus({ preventScroll: true })
      section.current?.scrollIntoView({ block: 'center' })
    }
  }, [linked, loaded])

  async function run(action) {
    setBusy(true)
    setActionError('')
    try {
      await action()
    } catch (failure) {
      setActionError(failure.message || 'Could not update the waitlist.')
    } finally {
      await load()
      setBusy(false)
    }
  }

  const { entries, canJoin } = waitlistView(data, machineId, date)
  const error = actionError || loadError
  if (!loaded) return null
  if (!entries.length && !canJoin && !error) {
    return linked ? (
      <p id="waitlist" ref={section} className="booking-slot-status" role="status" tabIndex={-1}>
        You have no active waitlist entries.
      </p>
    ) : null
  }

  return (
    <section className="booking-waitlist" aria-label="Waitlist"
      id={machineId ? undefined : 'waitlist'} tabIndex={-1} ref={section}>
      {!machineId && entries.length > 0 && <h2>Waitlist</h2>}
      {error && (
        <div className="current-bookings-message" role="alert">
          {error}
          <button type="button" className="waitlist-link" onClick={() => {
            setActionError('')
            void load()
          }}>{actionError ? 'Dismiss' : 'Retry'}</button>
        </div>
      )}
      {canJoin && !loadError && (
        <div className="waitlist-row waitlist-highlight">
          <div className="waitlist-copy">
            <strong>Fully booked for {dayLabel.format(dateLabelInstant(date))}</strong>
            <p>Get notified if a time opens up.</p>
          </div>
          <button type="button" className="create-button" disabled={busy}
            onClick={() => run(() => joinWaitlist(machineId, date))}>
            <ManagerIcon name="clock" size={17} />
            {busy ? 'Joining…' : 'Join waitlist'}
          </button>
        </div>
      )}
      {entries.map((entry) => (
        <WaitlistEntry key={entry.waitlist_id} entry={entry} data={data} busy={busy} run={run} />
      ))}
    </section>
  )
}
