import { useEffect, useMemo, useState } from 'react'
import { getSlotAvailability } from './api'
import { bookingDates, bookingStartAt, hoursLabel, machineStarts } from './bookingTimes'
import { buildingFormat, dateLabelInstant } from './buildingTime'
import { cartDate, cartLimit, cycleTime, dryerStarts, localDate, machineLabel, money, useCart } from './cart'
import { checkoutStorageKey, readCheckout } from './checkoutSession'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import CurrentBookings from './CurrentBookings'
import MachineIcon from './MachineIcon'
import { useMachineCatalog } from './useMachineCatalog'
import { useUser } from './UserContext'

const dayLabel = buildingFormat({ weekday: 'short', month: 'short', day: 'numeric' })

function canChooseMachine(machine) {
  return machine && machine.status !== 'maintenance' && machine.status !== 'out_of_order'
}

function MachinePicker({ catalog, missing }) {
  const cart = useCart()
  const remaining = catalog?.remaining_capacity
  const full = remaining === 0 || cart.items.length >= cartLimit
  const machines = (catalog?.machines ?? []).filter((machine) =>
    canChooseMachine(machine) && machine.open_slot_count > 0 &&
    !cart.items.some((item) => item.machine_id === machine.machine_id)
  )
  return (
    <>
      <section className="signup-intro">
        <h1>Book a machine</h1>
        {remaining != null && <p>{remaining} {remaining === 1 ? 'booking' : 'bookings'} left</p>}
      </section>
      <CurrentBookings />
      {missing && <p className="book-picker-notice" role="alert">This machine is unavailable.</p>}
      {cart.items.length > 0 && (
        <a className="cart-preview" href="/cart">
          {cart.pending ? 'Review payment' : cart.expired ? 'Review expired cart' : 'View cart'}
          <span>{cart.items.length} selected · {money.format(cart.total)} →</span>
        </a>
      )}
      {full && <p className="book-picker-notice" role="status">
        You’ve reached your booking limit. You can still look at open times.{' '}
        <a href="/history">View booking history</a>
      </p>}
      {!cart.expired && !cart.pending && ['washer', 'dryer'].map((type) => {
        const group = machines.filter((item) => item.type === type)
        if (!group.length) return null
        return (
          <section key={type} className="book-picker-group">
            <h2>{type === 'dryer' ? 'Dryers' : 'Washers'}</h2>
            <div className="book-picker-list">
              {group.map((item) => (
                <a href={'/book?machine=' + item.machine_id} className="book-picker-item" key={item.machine_id}>
                  <span className="book-picker-name">{machineLabel(item)}</span>
                  <span className="book-picker-meta">{money.format(item.cost)} · {item.duration_min} min</span>
                  <span className="book-picker-arrow" aria-hidden="true">→</span>
                </a>
              ))}
            </div>
          </section>
        )
      })}
      {!cart.items.length && !machines.length && (
        <p className="book-picker-empty">No machines have open booking times. <a href="/machines">See all machines</a></p>
      )}
    </>
  )
}

function ChooseTime({ machine, remaining, retry }) {
  const cart = useCart()
  const { items, id: cartId } = cart
  const machineId = machine.machine_id
  const existing = items.find((item) => item.machine_id === machineId)
  const params = new URLSearchParams(window.location.search)
  const [dates] = useState(bookingDates)
  const fixedDay = items.some((item) => item.machine_id !== machineId)
  const [day, setDay] = useState(() => {
    if (items.length) return localDate(items[0].start_at)
    const requested = params.get('date')
    return dates.includes(requested) ? requested : dates[0]
  })
  const [choice, setChoice] = useState(() => existing?.start_at ?? bookingStartAt(day, params.get('time')))
  const [availability, setAvailability] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const full = !existing && (remaining === 0 || items.length >= cartLimit)
  // Times stay visible and selectable at the limit; only adding is blocked.
  const blocked = cart.loading || full || cart.pending || (cart.expired && !existing)

  const { type: machineType, open_hour: openHour, close_hour: closeHour, duration_min: cycleMinutes } = machine
  const starts = useMemo(() => {
    const hours = { open_hour: openHour, close_hour: closeHour, duration_min: cycleMinutes }
    const options = new Set(machineStarts(hours, fixedDay ? [day] : dates))
    if (machineType === 'dryer') {
      for (const end of dryerStarts(items)) options.add(end)
    }
    // Independently chosen times stay editable if a washer is later removed.
    if (existing) options.add(existing.start_at)
    return [...options].sort()
  }, [closeHour, cycleMinutes, dates, day, existing, fixedDay, items, machineType, openHour])

  useEffect(() => {
    if (cart.loading) return
    let active = true
    getSlotAvailability({ machineId, cartId, starts }).then((slots) => {
      const times = new Map(slots.map((slot) => [slot.start_at, slot.available]))
      if (starts.some((start) => typeof times.get(start) !== 'boolean')) {
        throw new Error('Some times could not be checked.')
      }
      if (active) setAvailability({ times, starts })
    }).catch((failure) => {
      if (active) setAvailability({ error: failure.message, starts })
    })
    return () => { active = false }
  }, [cart.loading, cartId, machineId, starts, machine])

  const current = availability?.starts === starts ? availability : null
  const slots = current?.times
  const dayStarts = starts.filter((start) => localDate(start) === day)
  const available = Boolean(slots?.get(choice) && dayStarts.includes(choice))
  const canAdd = available && !blocked
  const end = choice && new Date(Date.parse(choice) + machine.duration_min * 60000)
  const washers = items.filter((item) => item.machine_type === 'washer')
  const action = existing ? 'Save time' : 'Add to cart'

  async function add() {
    if (!canAdd || saving) return
    setSaving(true)
    setError('')
    const item = {
      machine_id: machineId,
      machine_type: machine.type,
      start_at: choice,
      end_at: end.toISOString().replace('.000Z', 'Z'),
      amount: Number(machine.cost).toFixed(2),
    }
    try {
      await cart.replace([...items.filter((line) => line.machine_id !== machineId), item])
      window.location.assign('/cart')
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
      retry()
    }
  }

  let notice = ''
  if (cart.pending) notice = 'Review your last payment before changing the cart.'
  else if (cart.expired && !existing) notice = 'Your hold expired. Review your cart to hold the times again.'
  else if (current?.error) notice = current.error
  else if (!slots) notice = 'Checking start times…'
  else if (!dayStarts.some((start) => slots.get(start))) notice = 'No open times on this date.'
  else if (choice && !available) notice = 'That time is unavailable. Choose another time.'

  return (
    <>
      <section className="signup-intro">
        <h1>{existing ? 'Edit your time' : 'Choose a time'}</h1>
      </section>
      <section className="booking-summary">
        <MachineIcon type={machine.type} />
        <div>
          <h2>{machineLabel(machine)}</h2>
          <p>Building {machine.building_id} · {machine.duration_min} min · {money.format(machine.cost)}</p>
          {hoursLabel(machine) && <p>Booking hours: {hoursLabel(machine)}</p>}
        </div>
      </section>
      <section className="booking-date">
        <h2>{fixedDay ? 'Cart date' : 'Date'}</h2>
        {fixedDay ? <p>{cartDate.format(dateLabelInstant(day))}</p> : (
          <div className="booking-options">
            {dates.map((date) => {
              const soldOut = slots && !starts.some((start) => localDate(start) === date && slots.get(start))
              return (
                <button key={date} className={date === day ? 'selected' : ''}
                  disabled={saving || soldOut} aria-pressed={date === day}
                  onClick={() => { setDay(date); setChoice(null); setError('') }}>
                  {dayLabel.format(dateLabelInstant(date))}
                  {soldOut && <span className="booking-slot-label">Sold out</span>}
                </button>
              )
            })}
          </div>
        )}
      </section>
      <section className="booking-times">
        <h2>Start time</h2>
        <div className="booking-options">
          {dayStarts.map((start) => {
            const open = slots?.get(start)
            const selected = available && choice === start
            const finishing = washers.filter((washer) => washer.end_at === start)
            const handoff = machine.type === 'dryer' && finishing.length > 0
            return (
              <button key={start} className={selected ? 'selected' : ''} aria-pressed={selected}
                disabled={saving || !open} onClick={() => { setChoice(start); setError('') }}>
                {cycleTime.format(new Date(start))}
                {open === false ? <span className="booking-slot-label">Unavailable</span>
                  : handoff && (
                    <span className="booking-slot-label">
                      After {finishing.length === 1 ? machineLabel(finishing[0]) : finishing.length + ' washes'}
                    </span>
                  )}
              </button>
            )
          })}
        </div>
        {notice && <p className="booking-slot-status" role="status">{notice}</p>}
        {current?.error && <button className="booking-availability-retry" onClick={retry}>Check again</button>}
      </section>
      <div className="checkout-aside">
        <section className="booking-capacity">
          <h2>Selected cycle</h2>
          <p>{cartDate.format(dateLabelInstant(day))}</p>
          <p>{available ? cycleTime.formatRange(new Date(choice), end) : 'Select a start time'}</p>
          <p className="booking-summary-note" role={full ? 'status' : undefined}>
            {full ? 'You’ve reached your booking limit, so you can look at times but not book more.'
              : cart.expired ? 'Check availability in your cart to hold this time.'
              : items.length ? 'All machines share the same timer.'
                : 'Your 5-minute hold starts when you add the first machine.'}
          </p>
        </section>
        {error && <p className="payment-notice" role="alert">{error}</p>}
        <button className="booking-continue" disabled={!canAdd || saving} onClick={add}>
          {saving ? 'Saving…' : full ? 'Booking limit reached' : action}
        </button>
        <a className="cart-browse" href={items.length ? '/cart' : '/machines'}>
          {items.length ? 'View cart' : 'Back to machines'}
        </a>
      </div>
    </>
  )
}

function Book() {
  const { user } = useUser()
  const cart = useCart()
  const { catalog, error, retry } = useMachineCatalog()
  const params = new URLSearchParams(window.location.search)
  const machineId = Number(params.get('machine'))
  const machine = catalog?.machines.find((item) => item.machine_id === machineId)

  // Complete retries from old single-machine and washer/dryer payment links.
  const [saved] = useState(() => {
    if (!machineId || !bookingStartAt(params.get('date'), params.get('time'))) return false
    const key = checkoutStorageKey(user.id, machineId, params.get('dryer'), params.get('date'), params.get('time'))
    return Boolean(readCheckout(key)?.request)
  })
  useEffect(() => {
    if (saved) window.location.replace('/pay' + window.location.search)
  }, [saved])

  let content
  if (error || cart.error) {
    content = <div className="book-picker-empty" role="alert">
      {cart.error || error.message}
      <button className="booking-availability-retry" onClick={cart.error ? cart.refresh : retry}>Try again</button>
    </div>
  } else if (saved || !catalog) {
    content = <p className="booking-slot-status" role="status">Checking your booking…</p>
  } else if (!canChooseMachine(machine)) {
    content = <MachinePicker catalog={catalog} missing={Boolean(machineId)} />
  } else {
    content = <ChooseTime machine={machine} remaining={catalog.remaining_capacity} retry={retry} />
  }

  return (
    <main className="signup-page book-page">
      <ResidentHeader />
      {content}
      <ResidentNav active="book" />
    </main>
  )
}

export default Book
