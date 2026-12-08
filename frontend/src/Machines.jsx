import { useEffect, useState } from 'react'
import { getMachineCatalog } from './api'
import { bookingStarts } from './bookingTimes'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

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

  return (
    <main className="signup-page machines-page">
      <ResidentHeader />

      <section className="machines-heading">
        <h1>Laundry machines</h1>
        <p>Choose a machine to see its available times.</p>
        {remainingCapacity === null && <p role="status">Unlimited demo bookings</p>}
        {remainingCapacity != null && (
          <p role="status">{remainingCapacity} {remainingCapacity === 1 ? 'booking' : 'bookings'} remaining</p>
        )}
        {remainingCapacity === 0 && (
          <p>You’ve reached your booking limit. <a href="/history">View booking history</a></p>
        )}
      </section>

      <div className="machine-filters" aria-label="Filter machines">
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

      <section className="machine-list" aria-label="Laundry machines">
        {loading && <p role="status">Loading machines…</p>}
        {error && (
          <div>
            <p role="alert">
              {catalog ? 'The machine list could not be refreshed.' : 'Unable to load machines.'}
            </p>
            <button type="button" onClick={() => setRequestVersion((version) => version + 1)}>
              Try again
            </button>
          </div>
        )}

        {!loading && !error && visibleMachines.length === 0 && (
          <p>No machines found.</p>
        )}

        {visibleMachines.map((machine) => {
          const slotsVerified = Number.isInteger(machine.open_slot_count)
          const hasCapacity = remainingCapacity === null || remainingCapacity > 0
          const canBook = !error && slotsVerified && machine.open_slot_count > 0 &&
            hasCapacity && !outOfService.has(machine.status)
          return (
            <article className="machine-card" key={machine.machine_id}>
              <div className="machine-card-top">
                <h2>
                  {machine.type === 'washer' ? 'Washer' : 'Dryer'}{' '}
                  {machine.machine_id}
                </h2>
                <span className="machine-status" data-status={machine.status}>
                  {statusLabels[machine.status]}
                </span>
              </div>

              <p className="machine-details">
                {'$' + Number(machine.cost).toFixed(2)} <span>/</span>{' '}
                {machine.duration_min} min cycle
              </p>

              {machine.active_booking_until && (
                <p className="machine-details">
                  Reserved until{' '}
                  <time dateTime={machine.active_booking_until}>
                    {reservationTime.format(new Date(machine.active_booking_until))}
                  </time>
                </p>
              )}
              {machine.next_booking_at && (
                <p className="machine-details">
                  Next reservation{' '}
                  <time dateTime={machine.next_booking_at}>
                    {reservationTime.format(new Date(machine.next_booking_at))}
                  </time>
                </p>
              )}
              {machine.reservation_count > 1 && (
                <p className="machine-details">{machine.reservation_count} reservations</p>
              )}

              {slotsVerified && (
                <p className="machine-details">
                  {machine.open_slot_count === 0
                    ? 'No open times'
                    : machine.open_slot_count + (machine.open_slot_count === 1 ? ' open time' : ' open times')}
                </p>
              )}

              <div className="machine-card-bottom">
                <p>Building {machine.building_id}</p>
                <button
                  type="button"
                  className={canBook ? 'machine-book primary' : 'machine-book disabled'}
                  disabled={!canBook}
                  onClick={() => {
                    window.location.href = '/book?machine=' + machine.machine_id
                  }}
                >
                  Book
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
