import { useEffect, useState } from 'react'
import { claimWaitlistOffer, getWaitlist, joinWaitlist, leaveWaitlist } from './residentExtras'
import { notifyBookingUpdate } from './bookingUpdates'
import './residentExtras.css'

// Resident waitlist panel (#64). Join a washer/dryer line when machines are full; when a
// cancellation frees a slot, the front of the line is offered it with a 10-minute countdown.
const POLL_MS = 10000
const TYPES = [['washer', 'Washers'], ['dryer', 'Dryers']]

function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export default function Waitlist() {
  const [entries, setEntries] = useState([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  function applyWaitlist(data) {
    setEntries(data.entries)
    setError('')
  }

  function waitlistError(failure) {
    setError(failure.message || 'Could not load the waitlist.')
  }

  // Used after the resident acts, so the panel shows the result before the buttons re-enable.
  async function load() {
    try {
      applyWaitlist(await getWaitlist())
    } catch (failure) {
      waitlistError(failure)
    }
  }

  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const data = await getWaitlist()
        if (active) applyWaitlist(data)
      } catch (failure) {
        if (active) waitlistError(failure)
      }
    }
    void refresh()
    const timer = setInterval(refresh, POLL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  // Tick every second so the claim countdown moves without a refresh.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const byType = Object.fromEntries(entries.map((entry) => [entry.machine_type, entry]))

  async function run(label, action) {
    setBusy(label)
    setError('')
    try {
      await action()
      await load()
    } catch (failure) {
      setError(failure.message || 'Something went wrong.')
    } finally {
      setBusy('')
    }
  }

  async function claim(id) {
    setBusy(`claim-${id}`)
    setError('')
    try {
      await claimWaitlistOffer(id)
      notifyBookingUpdate() // refresh Current bookings so the new reservation shows up
      await load()
    } catch (failure) {
      setError(failure.message || 'Could not claim the slot.')
      await load()
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="waitlist" aria-labelledby="waitlist-title">
      <h2 id="waitlist-title">Waitlist</h2>
      <p className="waitlist-intro">
        Join a line when every machine is booked. If someone cancels, the next person in line gets
        10 minutes to claim the freed slot.
      </p>
      {error && <p className="waitlist-error" role="alert">{error}</p>}
      <div className="waitlist-lines">
        {TYPES.map(([type, label]) => {
          const entry = byType[type]
          const offer = entry?.offer
          const joinKey = `join-${type}`
          return (
            <div className="waitlist-line" key={type}>
              <div className="waitlist-line-head">
                <strong>{label}</strong>
                {!entry && (
                  <button
                    type="button"
                    className="waitlist-join"
                    disabled={busy === joinKey}
                    onClick={() => run(joinKey, () => joinWaitlist(type))}
                  >
                    {busy === joinKey ? 'Joining…' : 'Join waitlist'}
                  </button>
                )}
              </div>

              {entry && !offer && (
                <div className="waitlist-status">
                  <span>
                    In line · {entry.position === 0 ? 'you’re next' : `${entry.position} ahead of you`}
                  </span>
                  <button
                    type="button"
                    className="waitlist-leave"
                    disabled={busy === `leave-${entry.waitlist_id}`}
                    onClick={() => run(`leave-${entry.waitlist_id}`, () => leaveWaitlist(entry.waitlist_id))}
                  >
                    Leave
                  </button>
                </div>
              )}

              {entry && offer && (
                <div className="waitlist-offer" role="status">
                  <span>
                    A machine opened up! Claim within{' '}
                    <strong>{countdown(Date.parse(offer.expires_at) - now)}</strong>
                  </span>
                  <button
                    type="button"
                    className="waitlist-claim"
                    disabled={busy === `claim-${entry.waitlist_id}`}
                    onClick={() => claim(entry.waitlist_id)}
                  >
                    {busy === `claim-${entry.waitlist_id}` ? 'Claiming…' : 'Claim slot'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
