import { useState } from 'react'
import { useCart } from './cart'
import { useMachineCatalog } from './useMachineCatalog'
import MachineCard from './MachineCard'
import ReportProblemDialog from './ReportProblemDialog'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import laundryRoom from './assets/laundry-room.webp'
import residentAtWasher from './assets/resident-at-washer.webp'
import { buildingFormat } from './buildingTime'

const statusLabels = {
  available: 'Ready',
  in_use: 'In use',
  maintenance: 'Maintenance',
  out_of_order: 'Out of order',
}
const outOfService = new Set(['maintenance', 'out_of_order'])
const machineFilters = ['All', 'Washers', 'Dryers']

const reservationTime = buildingFormat({
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function BookingAllowance({ remaining, cart }) {
  if (cart.error) {
    return <p className="machines-limit" role="alert"><a href="/cart">Refresh your cart to book</a></p>
  }
  if (cart.pending || cart.expired) {
    return (
      <p className="machines-limit" role="status">
        {cart.pending ? <a href="/cart">Review your payment</a> : <>Hold expired. <a href="/cart">Review cart</a></>}
      </p>
    )
  }
  if (remaining === undefined) return null
  if (remaining === null) return <p role="status">No booking limit in demo mode</p>
  if (remaining > 0) return <p role="status">{remaining} {remaining === 1 ? 'booking' : 'bookings'} left</p>
  return (
    <p className="machines-limit" role="status">You’ve reached your booking limit.{' '}
      {cart.items.length ? <a href="/cart">View cart</a> : <a href="/history">View booking history</a>}
    </p>
  )
}

function Machines({ machinesTitle }) {
  const [filter, setFilter] = useState('All')
  const [reporting, setReporting] = useState(null)
  const { catalog, error, retry } = useMachineCatalog()
  const cart = useCart()
  const loading = !catalog && !error
  const remainingCapacity = catalog?.remaining_capacity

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
          <h1 ref={machinesTitle} aria-label="Laundry machines">
            <span><span className="hop-letter">L</span>aun<span className="hop-letter">d</span>ry</span>{' '}
            <span><span className="hop-letter">m</span>achine<span className="hop-letter hop-letter-final">s</span></span>
          </h1>
          <BookingAllowance remaining={remainingCapacity} cart={cart} />
          {cart.notice && <p role="status">{cart.notice} <a href="/cart">Review cart</a></p>}
        </div>
        <div className="machines-heading-art" aria-hidden="true">
          <img src={laundryRoom} alt="" width="640" height="481" />
          <svg className="laundry-suds" viewBox="0 0 72 74" fill="none">
            <g stroke="currentColor" strokeWidth="1.5">
              <circle cx="39" cy="40" r="16" fill="currentColor" fillOpacity=".1" />
              <circle cx="15" cy="62" r="7" />
              <circle cx="63" cy="14" r="5" />
              <path d="M30 36q2-5 7-6" strokeLinecap="round" strokeWidth="3" />
            </g>
            <path d="M14 10q1 9 9 10-8 1-9 10-1-9-9-10 8-1 9-10Z" fill="currentColor" />
          </svg>
        </div>
      </section>

      <div className="machine-toolbar">
        <div className="machine-filters" role="group" aria-label="Filter machines">
          {machineFilters.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {option}
            </button>
          ))}
          {/* Clip the white labels with the pill so text stays readable throughout the slide. */}
          <span className="machine-filter-pill" aria-hidden="true"
            style={{ '--position': machineFilters.indexOf(filter), '--options': machineFilters.length }}>
            {machineFilters.map(option => <span key={option}>{option}</span>)}
          </span>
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
            <button type="button" onClick={retry}>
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
          const selected = cart.items.some((item) => item.machine_id === machine.machine_id)
          // Keep the calendar accessible for a fully booked day or a later date.
          const canView = !error && !cart.loading && !cart.pending && !cart.expired && !cart.error &&
            !outOfService.has(machine.status) && (selected || slotsVerified)
          return (
            <MachineCard key={machine.machine_id} machine={machine} statusLabel={statusLabels[machine.status]}
              className={selected ? 'in-cart' : ''}>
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

              {selected && <p className="machine-in-cart">In cart</p>}
              <div className="machine-card-bottom">
                {slotsVerified && (
                  <p className="machine-openings">
                    {machine.open_slot_count === 0
                      ? 'No slots in the next 3 days'
                      : machine.open_slot_count + (machine.open_slot_count === 1 ? ' open slot' : ' open slots')}
                  </p>
                )}
                <button
                  type="button"
                  aria-describedby={'machine-name-' + machine.machine_id}
                  className={canView ? 'machine-book primary' : 'machine-book disabled'}
                  disabled={!canView}
                  onClick={() => {
                    // A machine already in the cart can take more times; at the limit, times can still be viewed.
                    window.location.href = '/book?machine=' + machine.machine_id
                  }}
                >
                  View times <span aria-hidden="true">→</span>
                </button>
              </div>
              <button type="button" className="machine-report" aria-haspopup="dialog"
                aria-describedby={'machine-name-' + machine.machine_id} onClick={() => setReporting(machine)}>
                Report a problem
              </button>
            </MachineCard>
          )
        })}
      </section>

      {reporting && (
        <ReportProblemDialog key={reporting.machine_id} machine={reporting} onClose={() => setReporting(null)} />
      )}

      <ResidentNav active="machines" />
    </main>
  )
}

export default Machines
