import { useCallback, useEffect, useRef, useState } from 'react'
import { getMachineCatalog, getSlotAvailability } from './api'
import BookingReceipt from './BookingReceipt'
import { bookingDates, bookingStarts, bookingStartAt, bookingTimes } from './bookingTimes'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { checkoutStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import CurrentBookings from './CurrentBookings'
import { useUser } from './UserContext'

const bookingLimitMessage = 'You’ve reached your booking limit.'
const amountFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const dateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
})

function machineLabel(type, id) {
  return (type === 'dryer' ? 'Dryer ' : 'Washer ') + id
}

function canChooseMachine(machine) {
  // "In use" machines can still be booked for a later time.
  return machine && machine.status !== 'out_of_order' && machine.status !== 'maintenance'
}

function chooseMachines(catalog, machineId, dryerChoice) {
  const machines = catalog?.machines ?? []
  const machine = machines.find((item) => item.machine_id === machineId)
  const dryers = machines.filter((item) =>
    item.type === 'dryer' && canChooseMachine(item) && item.building_id === machine?.building_id
  )
  const selectedDryer = machine?.type === 'washer'
    ? dryers.find((item) => item.machine_id === dryerChoice)
    : null
  const dryer = selectedDryer ?? dryers[0]
  const dryerUnavailable = machine?.type === 'washer' && dryerChoice !== null && !selectedDryer
  const selectedMachineId = canChooseMachine(machine) ? machine.machine_id : null
  const selectedDryerId = selectedDryer?.machine_id ?? null
  const remainingCapacity = catalog?.remaining_capacity
  const roomForSelection = remainingCapacity === null ||
    remainingCapacity >= (selectedDryerId === null ? 1 : 2)
  const canCheckSelection = selectedMachineId !== null && !dryerUnavailable && roomForSelection

  return { machine, dryer, dryerUnavailable, selectedMachineId, selectedDryerId, canCheckSelection }
}

function selectionKeyFor(machineId, dryerId) {
  return JSON.stringify([machineId, dryerId])
}

async function readAvailability(machineId, dryerId, starts) {
  const slots = await getSlotAvailability({ machineId, dryerId, starts })
  if (!Array.isArray(slots)) throw new Error('Start-time availability could not be checked.')
  const availability = new Map(slots.map((slot) => [slot?.start_at, slot?.available]))

  if (starts.some((start) => typeof availability.get(start) !== 'boolean')) {
    throw new Error('Some start times could not be checked.')
  }
  return availability
}

function storedCheckout(userId, machineId, dryerId, date, time) {
  if (!machineId || !bookingStartAt(date, time)) return null
  const key = checkoutStorageKey(userId, machineId, dryerId, date, time)
  const checkout = readCheckout(key)
  return checkout?.request ? { key, checkout } : null
}

function Book() {
  const { user } = useUser()
  const params = new URLSearchParams(window.location.search)
  const machineId = Number(params.get('machine'))
  const requestedDate = params.get('date')
  const requestedTime = params.get('time')
  const requestedDryer = Number(params.get('dryer')) || null

  const [dates] = useState(bookingDates)
  const [catalog, setCatalog] = useState(null)
  const [error, setError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [date, setDate] = useState(dates.includes(requestedDate) ? requestedDate : dates[0])
  const [time, setTime] = useState(bookingTimes.includes(requestedTime) ? requestedTime : bookingTimes[0])
  const [dryerChoice, setDryerChoice] = useState(requestedDryer)
  const [availability, setAvailability] = useState(null)
  const [savedCheckout, setSavedCheckout] = useState(() =>
    storedCheckout(user.id, machineId, requestedDryer, requestedDate, requestedTime)
  )
  const requestIdRef = useRef(0)
  const hasSavedCheckout = Boolean(savedCheckout)
  const needsPaymentReview = hasSavedCheckout && !savedCheckout.checkout.receipt

  const returnToBooking = useCallback(() => {
    saveCheckout(savedCheckout.key, null)
    setSavedCheckout(null)
    setAvailability(null)
  }, [savedCheckout])

  useEffect(() => {
    if (needsPaymentReview) window.location.replace('/pay' + window.location.search)
  }, [needsPaymentReview])

  useEffect(() => {
    if (hasSavedCheckout) return

    let mounted = true
    const starts = bookingStarts(dates)

    async function refresh() {
      const requestId = ++requestIdRef.current
      let nextCatalog

      try {
        nextCatalog = await getMachineCatalog(starts)
      } catch (failure) {
        if (mounted && requestIdRef.current === requestId) {
          if (failure.status === 401) {
            setCatalog(null)
            setAvailability(null)
          }
          setError('Unable to load machine details.')
        }
        return
      }

      if (!mounted || requestIdRef.current !== requestId) return
      setCatalog(nextCatalog)
      setError('')

      const nextSelection = chooseMachines(nextCatalog, machineId, dryerChoice)
      if (!nextSelection.canCheckSelection) return

      const { selectedMachineId, selectedDryerId } = nextSelection
      const key = selectionKeyFor(selectedMachineId, selectedDryerId)

      try {
        const slots = await readAvailability(selectedMachineId, selectedDryerId, starts)
        if (mounted && requestIdRef.current === requestId) setAvailability({ key, slots })
      } catch (failure) {
        if (mounted && requestIdRef.current === requestId) setAvailability({ key, error: failure })
      }
    }

    void refresh()
    const unsubscribe = subscribeToBookingUpdates(refresh)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [machineId, dates, dryerChoice, refreshVersion, hasSavedCheckout])

  const machines = catalog?.machines ?? []
  const remainingCapacity = catalog?.remaining_capacity
  const capacityFull = remainingCapacity === 0
  const { machine, dryer, dryerUnavailable, selectedMachineId, selectedDryerId, canCheckSelection } =
    chooseMachines(catalog, machineId, dryerChoice)
  const isDryer = machine?.type === 'dryer'
  const dryerSelected = selectedDryerId !== null
  const selectionKey = selectionKeyFor(selectedMachineId, selectedDryerId)
  const currentAvailability = availability?.key === selectionKey ? availability : null
  const capacityConflict = currentAvailability?.error?.code === 'booking_capacity'
  const slots = currentAvailability?.slots
  const selectedStart = bookingStartAt(date, time)
  const selectedSlotAvailable = slots?.get(selectedStart) === true
  const total = Number(machine?.cost) + (dryerSelected ? Number(dryer.cost) : 0)

  function refreshAvailability() {
    setRefreshVersion((version) => version + 1)
  }

  function selectDryer(id) {
    setDryerChoice(id)
    setAvailability(null)
  }

  function continueToPayment() {
    const query = new URLSearchParams({
      machine: String(selectedMachineId),
      date,
      time,
      dryer: selectedDryerId === null ? 'false' : String(selectedDryerId),
    })
    window.location.assign('/pay?' + query.toString())
  }

  if (savedCheckout?.checkout.receipt) {
    return <BookingReceipt receipt={savedCheckout.checkout.receipt} onUnavailable={returnToBooking} />
  }
  if (needsPaymentReview) return <p role="status">Opening payment…</p>

  if (!catalog && !error) {
    return <p role="status">Loading machine details...</p>
  }

  // Show the machine picker for the Book tab or a machine that cannot be booked.
  if (!catalog || selectedMachineId === null) {
    const available = capacityFull ? [] : machines.filter((item) => canChooseMachine(item) && item.open_slot_count > 0)
    const groups = [
      { label: 'Washers', items: available.filter((item) => item.type === 'washer') },
      { label: 'Dryers', items: available.filter((item) => item.type === 'dryer') },
    ].filter((group) => group.items.length > 0)

    let notice = ''
    if (!catalog) notice = error
    else if (capacityFull) notice = bookingLimitMessage
    else if (machineId) notice = 'That machine isn’t available to book right now. Pick another one below.'

    return (
      <main className="signup-page book-page book-picker-page">
        <ResidentHeader />

        <section className="signup-intro">
          <h1>Book a machine</h1>
          {remainingCapacity === null && <p>Unlimited demo bookings</p>}
          {remainingCapacity != null && (
            <p>{remainingCapacity} {remainingCapacity === 1 ? 'booking' : 'bookings'} remaining</p>
          )}
        </section>

        <CurrentBookings />

        {notice && (
          <p className="book-picker-notice" role="alert">
            {notice}
            {capacityFull && <> <a href="/history">View booking history</a></>}
          </p>
        )}

        {!catalog && error && (
          <button type="button" className="booking-availability-retry" onClick={refreshAvailability}>
            Retry availability
          </button>
        )}

        {catalog && !capacityFull && groups.length === 0 && (
          <div className="book-picker-empty">
            <p>No machines have open booking times.</p>
            <a href="/machines">See all machines</a>
          </div>
        )}

        {groups.map(({ label, items }) => (
          <section className="book-picker-group" key={label} aria-label={label}>
            <h2>{label}</h2>
            <div className="book-picker-list">
              {items.map((item) => (
                <a className="book-picker-item" href={'/book?machine=' + item.machine_id} key={item.machine_id}>
                  <span className="book-picker-name">{machineLabel(item.type, item.machine_id)}</span>
                  <span className="book-picker-meta">
                    {amountFormat.format(item.cost)} · {item.duration_min} min · Building {item.building_id}
                  </span>
                  <span className="book-picker-arrow" aria-hidden="true">→</span>
                </a>
              ))}
            </div>
          </section>
        ))}

        <ResidentNav active="book" />
      </main>
    )
  }

  let slotStatus = ''
  if (capacityFull || (capacityConflict && !dryerSelected)) slotStatus = bookingLimitMessage
  else if (dryerUnavailable) slotStatus = 'The selected dryer is unavailable.'
  else if (dryerSelected && remainingCapacity === 1) {
    slotStatus = 'You have 1 booking remaining. Deselect the dryer to book the washer.'
  } else if (capacityConflict) {
    slotStatus = 'Your booking limit changed. Deselect the dryer to check washer-only times.'
  } else if (!currentAvailability) slotStatus = error || 'Checking available start times…'
  else if (currentAvailability.error) slotStatus = currentAvailability.error.message
  else if (!bookingTimes.some((option) => slots.get(bookingStartAt(date, option)) === true)) {
    slotStatus = dryerSelected
      ? 'This date is sold out for the pair. Choose another date or remove the dryer.'
      : 'This date is sold out. Choose another date to see its start times.'
  } else if (!selectedSlotAvailable) {
    slotStatus = dryerSelected
      ? 'This start time is unavailable for the pair. Choose another time or remove the dryer.'
      : time + ' is unavailable. Choose another time.'
  } else if (error) {
    slotStatus = 'Machine availability could not be refreshed.'
  }

  return (
    <main className="signup-page book-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Book a machine</h1>
      </section>

      <section className="booking-summary">
        <h2>{machineLabel(machine.type, machine.machine_id)}</h2>
        <p>
          Building {machine.building_id} ·
          {' '}{amountFormat.format(machine.cost)} / {machine.duration_min} min
        </p>
      </section>

      <section className="booking-date">
        <h2>Date</h2>
        <div className="booking-options">
          {dates.map((option) => {
            const soldOut = Boolean(slots) &&
              bookingTimes.every((startTime) => slots.get(bookingStartAt(option, startTime)) === false)
            return (
              <button
                key={option}
                type="button"
                className={date === option ? 'selected' : ''}
                aria-pressed={date === option}
                disabled={soldOut}
                onClick={() => setDate(option)}
              >
                {new Date(option + 'T12:00:00').toLocaleDateString(
                  'en-US',
                  { weekday: 'short', month: 'short', day: 'numeric' }
                )}
                {soldOut && <span className="booking-slot-label">Sold out</span>}
              </button>
            )
          })}
        </div>
      </section>

      <section className="booking-times">
        <h2>Preferred start time</h2>
        <div className="booking-options">
          {bookingTimes.map((option) => {
            const available = slots?.get(bookingStartAt(date, option))
            const selected = available === true && time === option
            return (
              <button
                key={option}
                type="button"
                className={selected ? 'selected' : ''}
                aria-label={option}
                aria-description={available === false ? 'Unavailable' : undefined}
                aria-pressed={selected}
                disabled={!canCheckSelection || available !== true}
                onClick={() => setTime(option)}
              >
                {option}
                {available === false && <span className="booking-slot-label">Unavailable</span>}
              </button>
            )
          })}
        </div>
        <p className="booking-slot-status" role={currentAvailability?.error || error ? 'alert' : 'status'}>
          {slotStatus}
          {(capacityFull || capacityConflict) && <> <a href="/history">View booking history</a></>}
        </p>
        {(dryerUnavailable || (dryerSelected && !selectedSlotAvailable)) && (
          <button type="button" className="booking-availability-retry" onClick={() => selectDryer(null)}>
            {dryerUnavailable ? 'Remove unavailable dryer' : 'Remove dryer'}
          </button>
        )}
        {(error || (currentAvailability?.error && !capacityConflict)) && (
          <button type="button" className="booking-availability-retry" onClick={refreshAvailability}>
            Retry availability
          </button>
        )}
      </section>

      {!isDryer && dryer && (
        <label className="booking-addon">
          <input
            type="checkbox"
            checked={dryerSelected}
            onChange={(event) => selectDryer(event.target.checked ? dryer.machine_id : null)}
          />
          <span className="addon-check" aria-hidden="true">{dryerSelected ? '✓' : ''}</span>
          <span className="addon-details">
            <strong>Add Dryer {dryer.machine_id}</strong>
            <span>{dryer.duration_min} min · +{amountFormat.format(dryer.cost)}</span>
          </span>
        </label>
      )}

      <div className="checkout-aside">
        <section className="booking-capacity">
          <h2>Booking summary</h2>
          <p>
            <strong>Machines: </strong>
            {machineLabel(machine.type, machine.machine_id)}
            {dryerSelected && (' + Dryer ' + selectedDryerId)}
          </p>
          <p><strong>Date: </strong>{dateFormat.format(new Date(date + 'T12:00:00'))}</p>
          <p><strong>Preferred start: </strong>{selectedSlotAvailable ? time : 'Choose a time'}</p>
          <p><strong>Machine subtotal: </strong>{amountFormat.format(total)}</p>
          {remainingCapacity === null && <p role="status">Unlimited demo bookings</p>}
          {remainingCapacity != null && (
            <p role="status">{remainingCapacity} {remainingCapacity === 1 ? 'booking' : 'bookings'} remaining</p>
          )}
          <p className="booking-summary-note">Availability can change until your reservation is confirmed.</p>
        </section>

        <button
          className="booking-continue"
          type="button"
          disabled={Boolean(error) || !canCheckSelection || !selectedSlotAvailable}
          onClick={continueToPayment}
        >
          Continue to payment
        </button>
      </div>

      <ResidentNav active="book" />
    </main>
  )
}

export default Book
