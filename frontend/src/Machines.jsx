import { useEffect, useState } from 'react'
import { getMachineCatalog } from './api'
import { bookingStarts } from './bookingTimes'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import laundryRoom from './assets/laundry-room.webp'
import residentAtWasher from './assets/resident-at-washer.webp'

const statusLabels = {
  available: 'Ready',
  in_use: 'In use',
  maintenance: 'Maintenance',
  out_of_order: 'Out of order',
}
const outOfService = new Set(['maintenance', 'out_of_order'])

const reservationTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function MachineIcon({ type }) {
  return (
    <svg className="machine-icon" data-type={type} viewBox="0 0 48 48" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="10" y="5" width="28" height="37" rx="3.5" />
      <path d="M10 15h28M15 10h6" />
      <circle cx="32" cy="10" r="1" fill="currentColor" />
      {type === 'washer' ? (
        <>
          <circle cx="24" cy="27.5" r="8.5" />
          <path d="M16 28q4-4 8 0t8 0" />
        </>
      ) : (
        <>
          <rect x="15" y="19" width="18" height="17" rx="4" />
          <path d="M21 31c-3-3 3-4 0-7m6 7c-3-3 3-4 0-7" />
        </>
      )}
    </svg>
  )
}

function Machines() {
  const [filter, setFilter] = useState('All')
  const [requestVersion, setRequestVersion] = useState(0)
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState(null)
  const loading = !catalog && !error
  const remainingCapacity = catalog?.remaining_capacity

  useEffect(() => {
    let mounted = true
    let requestId = 0

    async function refresh() {
      const id = ++requestId
      try {
        const next = await getMachineCatalog(bookingStarts())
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
  }, [requestVersion])

  const visibleMachines = (catalog?.machines ?? []).filter(
    (machine) =>
      filter === 'All' ||
      (filter === 'Washers' && machine.type === 'washer') ||
      (filter === 'Dryers' && machine.type === 'dryer')
  )
  const machineGroup = filter === 'All' ? 'machines' : filter.toLowerCase()

  return (
    <main className="signup-page machines-page">
      <ResidentHeader />

      <section className="machines-heading">
        <div className="machines-heading-copy">
          <h1>Laundry machines</h1>
          {remainingCapacity === null && <p role="status">No booking limit in demo mode</p>}
          {remainingCapacity > 0 && (
            <p role="status">{remainingCapacity} {remainingCapacity === 1 ? 'booking' : 'bookings'} left</p>
          )}
          {remainingCapacity === 0 && (
            <p className="machines-limit" role="status">You’ve reached your booking limit. <a href="/history">View booking history</a></p>
          )}
        </div>
        <div className="machines-heading-art" aria-hidden="true">
          <img src={laundryRoom} alt="" width="640" height="481" />
        </div>
      </section>

      <div className="machine-toolbar">
        <div className="machine-filters" role="group" aria-label="Filter machines">
          {['All', 'Washers', 'Dryers'].map((option) => (
            <button
              key={option}
              type="button"
              className={filter === option ? 'selected' : ''}
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {option}
            </button>
          ))}
        </div>
        {catalog && !error && (
          <p className="machine-result-count">{visibleMachines.length} {visibleMachines.length === 1 ? 'machine' : 'machines'}</p>
        )}
      </div>

      <section className="machine-list" aria-label="Laundry machines">
        {loading && <p role="status">Loading machines…</p>}
        {error && (
          <div>
            <p role="alert">
              {catalog ? 'These times may be out of date. Refresh to book.' : 'We couldn’t load this building’s machines.'}
            </p>
            <button type="button" onClick={() => setRequestVersion((version) => version + 1)}>
              {catalog ? 'Refresh times' : 'Try again'}
            </button>
          </div>
        )}

        {!loading && !error && visibleMachines.length === 0 && (
          <div className="machines-empty" role="status">
            <img src={residentAtWasher} alt="" width="220" height="263" />
            <p>No {machineGroup} listed for this building.</p>
          </div>
        )}

        {visibleMachines.map((machine) => {
          const slotsVerified = Number.isInteger(machine.open_slot_count)
          const hasCapacity = remainingCapacity === null || remainingCapacity > 0
          const canBook = !error && slotsVerified && machine.open_slot_count > 0 &&
            hasCapacity && !outOfService.has(machine.status)
          return (
            <article className="machine-card" key={machine.machine_id} aria-labelledby={'machine-name-' + machine.machine_id}>
              <div className="machine-card-top">
                <MachineIcon type={machine.type} />
                <div className="machine-identity">
                  <h2 id={'machine-name-' + machine.machine_id}>
                    {machine.type === 'washer' ? 'Washer' : 'Dryer'} {machine.machine_id}
                  </h2>
                  <p>Building {machine.building_id}</p>
                </div>
                <span className="machine-status" data-status={machine.status}>
                  {statusLabels[machine.status]}
                </span>
              </div>

              <dl className="machine-specs">
                <div><dt>Price per cycle</dt><dd>{'$' + Number(machine.cost).toFixed(2)}</dd></div>
                <div><dt>Cycle length</dt><dd>{machine.duration_min} <span>min</span></dd></div>
              </dl>

              {machine.active_booking_until && (
                <p className="machine-details">
                  Booked until{' '}
                  <time dateTime={machine.active_booking_until}>
                    {reservationTime.format(new Date(machine.active_booking_until))}
                  </time>
                </p>
              )}
              {machine.next_booking_at && (
                <p className="machine-details">
                  Next booking ·{' '}
                  <time dateTime={machine.next_booking_at}>
                    {reservationTime.format(new Date(machine.next_booking_at))}
                  </time>
                </p>
              )}
              {machine.reservation_count > 1 && (
                <p className="machine-details">{machine.reservation_count} bookings</p>
              )}

              <div className="machine-card-bottom">
                {slotsVerified && (
                  <p className="machine-openings">
                    {machine.open_slot_count === 0
                      ? 'No open slots'
                      : machine.open_slot_count + (machine.open_slot_count === 1 ? ' open slot' : ' open slots')}
                  </p>
                )}
                <button
                  type="button"
                  aria-describedby={'machine-name-' + machine.machine_id}
                  className={canBook ? 'machine-book primary' : 'machine-book disabled'}
                  disabled={!canBook}
                  onClick={() => {
                    window.location.href = '/book?machine=' + machine.machine_id
                  }}
                >
                  View times <span aria-hidden="true">→</span>
                </button>
              </div>
            </article>
          )
        })}
      </section>

      <ResidentNav active="machines" />
    </main>
  )
}

export default Machines
