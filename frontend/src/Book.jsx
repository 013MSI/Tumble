import { useEffect, useMemo, useRef, useState } from 'react'
import { getSlotAvailability } from './api'
import { CartIcon } from './CartFlight'
import ManagerIcon from './ManagerIcon'
import { bookingDates, bookingStartAt, hoursLabel, machineStarts } from './bookingTimes'
import { buildingFormat, dateLabelInstant } from './buildingTime'
import { cartLimit, cycleTime, dryerStarts, localDate, machineLabel, money, overlapsCart, useCart } from './cart'
import { checkoutStorageKey, readCheckout } from './checkoutSession'
import { ResidentHeader, ResidentHeading, ResidentNav } from './ResidentLayout'
import CurrentBookings from './CurrentBookings'
import Waitlist from './Waitlist'
import MachineIcon from './MachineIcon'
import { useMachineCatalog } from './useMachineCatalog'
import { useUser } from './UserContext'

function canChooseMachine(machine) {
  return machine && machine.status !== 'maintenance' && machine.status !== 'out_of_order'
}

function MachinePicker({ catalog, missing }) {
  const cart = useCart()
  const remaining = catalog?.remaining_capacity
  const full = remaining === 0 || cart.items.length >= cartLimit
  // Even machines with no openings in the catalog's three-day window have
  // a calendar where residents can join a day's waitlist or book a later date.
  const machines = (catalog?.machines ?? []).filter(canChooseMachine)
  return (
    <>
      <ResidentHeading>
        <h1>Book a machine</h1>
        {remaining != null && <p>{remaining} {remaining === 1 ? 'booking' : 'bookings'} left</p>}
      </ResidentHeading>
      <CurrentBookings />
      <Waitlist />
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
                  <MachineIcon type={item.type} />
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
        <p className="book-picker-empty">No machines are available. <a href="/machines">See all machines</a></p>
      )}
    </>
  )
}

const WEEK = 7
const weekdayLabel = buildingFormat({ weekday: 'short' })
const monthDayLabel = buildingFormat({ month: 'short', day: 'numeric' })
const pickLabel = buildingFormat({ weekday: 'short', month: 'short', day: 'numeric' })
// Calendar math on YYYY-MM-DD strings, which are already building dates.
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const weekdayInitials = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function CalendarIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  )
}

// Every bookable date by month. Dates with picked times get a dot.
function CalendarDialog({ dates, day, marked, onPick, onClose }) {
  const dialog = useRef(null)
  const months = [...new Set(dates.map((date) => date.slice(0, 7)))]
  const [month, setMonth] = useState(day.slice(0, 7))
  const index = months.indexOf(month)
  const [year, monthNumber] = month.split('-').map(Number)
  const blanks = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay()
  const length = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const days = Array.from({ length }, (_, offset) => `${month}-${String(offset + 1).padStart(2, '0')}`)

  useEffect(() => {
    dialog.current.showModal()
  }, [])

  return (
    <dialog ref={dialog} className="booking-calendar" aria-labelledby="booking-calendar-month"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === dialog.current) onClose() }}>
      <div className="booking-calendar-body">
        <div className="booking-calendar-head">
          <button type="button" aria-label="Previous month" disabled={index <= 0}
            onClick={() => setMonth(months[index - 1])}>‹</button>
          <h2 id="booking-calendar-month">{monthLabel.format(new Date(Date.UTC(year, monthNumber - 1, 1)))}</h2>
          <button type="button" aria-label="Next month" disabled={index >= months.length - 1}
            onClick={() => setMonth(months[index + 1])}>›</button>
        </div>
        <div className="booking-calendar-grid">
          {weekdayInitials.map((initial, column) => <span key={column} aria-hidden="true">{initial}</span>)}
          {Array.from({ length: blanks }, (_, blank) => <span key={'blank' + blank} />)}
          {days.map((date) => {
            const open = dates.includes(date)
            const count = marked.get(date) ?? 0
            return (
              <button type="button" key={date} disabled={!open}
                className={[date === day && 'selected', count && 'has-picks'].filter(Boolean).join(' ') || undefined}
                aria-pressed={date === day}
                aria-label={pickLabel.format(dateLabelInstant(date)) + (count ? `, ${count} picked` : '')}
                onClick={() => { onPick(date); onClose() }}>
                {Number(date.slice(8))}
              </button>
            )
          })}
        </div>
        <p className="booking-calendar-note">You can book up to {dates.length} days ahead.</p>
        <button type="button" className="booking-calendar-close" onClick={onClose}>Close</button>
      </div>
    </dialog>
  )
}

function ChooseTime({ machine, remaining, retry }) {
  const cart = useCart()
  const { items, id: cartId } = cart
  const machineId = machine.machine_id
  const params = new URLSearchParams(window.location.search)
  // ?edit=<start> changes that cart line. Otherwise this adds times, on any
  // days, even if the machine is already in the cart at a different time.
  const editing = Date.parse(params.get('edit'))
  const existing = items.find((item) => item.machine_id === machineId && Date.parse(item.start_at) === editing)
  const others = items.filter((item) => item !== existing)
  const [dates] = useState(bookingDates)
  const [day, setDay] = useState(() => {
    const wanted = [existing && localDate(existing.start_at), params.get('date'), items[0] && localDate(items[0].start_at)]
    return wanted.find((date) => dates.includes(date)) ?? dates[0]
  })
  // Adding can pick several times. Editing changes one cart line, so it picks one.
  const [picked, setPicked] = useState(() => {
    const first = existing?.start_at ?? bookingStartAt(day, params.get('time'))
    return first ? [first] : []
  })
  // Availability by start time, kept as the resident moves between weeks.
  const [known, setKnown] = useState(() => new Map())
  const [checked, setChecked] = useState(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const full = !existing && (remaining === 0 || items.length >= cartLimit)
  // Times stay visible and selectable at the limit; only adding is blocked.
  const blocked = cart.loading || full || cart.pending || (cart.expired && !existing)
  // Bookings left for this visit. remaining already counts what's in the cart.
  const room = existing ? 1 : Math.max(0, Math.min(cartLimit - items.length, remaining ?? cartLimit))

  const week = Math.floor(Math.max(0, dates.indexOf(day)) / WEEK)
  const weekDates = useMemo(() => dates.slice(week * WEEK, week * WEEK + WEEK), [dates, week])
  const { type: machineType, open_hour: openHour, close_hour: closeHour, duration_min: cycleMinutes } = machine
  const starts = useMemo(() => {
    const hours = { open_hour: openHour, close_hour: closeHour, duration_min: cycleMinutes }
    const options = new Set(machineStarts(hours, weekDates))
    const extra = machineType === 'dryer' ? dryerStarts(items) : []
    // Independently chosen times stay editable if a washer is later removed.
    if (existing) extra.push(existing.start_at)
    for (const start of extra) if (weekDates.includes(localDate(start))) options.add(start)
    return [...options].sort()
  }, [closeHour, cycleMinutes, existing, items, machineType, openHour, weekDates])

  useEffect(() => {
    if (cart.loading) return
    let active = true
    // The server checks at most 100 starts per request.
    const batches = []
    for (let index = 0; index < starts.length; index += 100) batches.push(starts.slice(index, index + 100))
    Promise.all(batches.map((batch) => getSlotAvailability({ machineId, cartId, starts: batch }))).then((results) => {
      const times = new Map(results.flat().map((slot) => [slot.start_at, slot.available]))
      if (starts.some((start) => typeof times.get(start) !== 'boolean')) {
        throw new Error('Some times could not be checked.')
      }
      if (!active) return
      setKnown((previous) => new Map([...previous, ...times]))
      setChecked({ starts })
    }).catch((failure) => {
      if (active) setChecked({ starts, error: failure.message })
    })
    return () => { active = false }
  }, [cart.loading, cartId, machineId, starts, machine])

  const current = checked?.starts === starts ? checked : null
  const ready = Boolean(current && !current.error)
  const endOf = (start) => new Date(Date.parse(start) + cycleMinutes * 60000)
  // Availability ignores this cart's own holds, so a time that overlaps
  // another cart time on this machine is checked here.
  const inCart = (start) => overlapsCart(items, machineId, start, endOf(start).getTime(), existing)
  const openAt = (start) => known.get(start) === true && !inCart(start)
  const dayStarts = starts.filter((start) => localDate(start) === day)
  const noOpenTimes = ready && !dayStarts.some(openAt)
  // At the limit, times can still be picked to look at; only adding is blocked.
  // Keep the selected times in place as their new holds appear in the cart.
  const chosen = saving ? picked : picked.filter(openAt).sort()
  const canAdd = chosen.length > 0 && !blocked
  const addedToCart = saving && cart.arriving
  // Two picked times on one machine can't overlap (a dryer handoff can start mid-hour).
  const clashes = (start) => chosen.some((other) => other !== start &&
    Date.parse(other) < endOf(start).getTime() && Date.parse(start) < endOf(other).getTime())
  const pickedOn = new Map()
  for (const start of chosen) pickedOn.set(localDate(start), (pickedOn.get(localDate(start)) ?? 0) + 1)
  const washers = items.filter((item) => item.machine_type === 'washer')
  const action = existing ? 'Save time'
    : chosen.length > 1 ? `Add ${chosen.length} times to cart` : 'Add to cart'

  function toggle(start) {
    setError('')
    if (existing) return setPicked([start])
    setPicked(chosen.includes(start) ? chosen.filter((other) => other !== start) : [...chosen, start])
  }

  function chooseDay(date) {
    setDay(date)
    setError('')
  }

  async function add(event) {
    if (!canAdd || saving) return
    const button = event.currentTarget
    setPicked(chosen)
    setSaving(true)
    setError('')
    const added = chosen.map((start) => ({
      machine_id: machineId,
      machine_type: machine.type,
      start_at: start,
      end_at: endOf(start).toISOString().replace('.000Z', 'Z'),
      amount: Number(machine.cost).toFixed(2),
    }))
    try {
      await cart.replace([...others, ...added])
      if (existing) window.location.assign('/cart')
      else cart.openAfterAdd(button, added)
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
  else if (!ready) notice = 'Checking start times…'
  else if (noOpenTimes) notice = 'No open times on this date.'
  else if (picked.length && !chosen.length) notice = 'That time is unavailable. Choose another time.'
  else if (!existing && room > 1) notice = `Pick up to ${room} times, on any days.`

  return (
    <>
      <ResidentHeading>
        <h1>{existing ? 'Edit your time' : 'Choose times'}</h1>
      </ResidentHeading>
      <section className="booking-summary">
        <MachineIcon type={machine.type} />
        <div>
          <h2>{machineLabel(machine)}</h2>
          <p>Building {machine.building_id} · {machine.duration_min} min · {money.format(machine.cost)}</p>
          {hoursLabel(machine) && <p>Booking hours: {hoursLabel(machine)}</p>}
        </div>
      </section>
      <section className="booking-date">
        <h2>Date</h2>
        <div className="booking-date-row">
          <div className="booking-options booking-week">
            {weekDates.map((date) => {
              const soldOut = ready && !starts.some((start) => localDate(start) === date && openAt(start))
              const count = pickedOn.get(date)
              const instant = dateLabelInstant(date)
              return (
                <button key={date} className={date === day ? 'selected' : ''}
                  disabled={saving} aria-pressed={date === day}
                  aria-label={pickLabel.format(instant) + (count ? `, ${count} picked` : '') + (soldOut ? ', sold out' : '')}
                  onClick={() => chooseDay(date)}>
                  <span className="booking-week-day">{weekdayLabel.format(instant)}</span>
                  {monthDayLabel.format(instant)}
                  {soldOut ? <span className="booking-slot-label">Sold out</span>
                    : count > 0 && <span className="booking-slot-label">{count} picked</span>}
                </button>
              )
            })}
          </div>
          <button type="button" className="booking-calendar-button" disabled={saving}
            aria-label="Choose another date" aria-haspopup="dialog" onClick={() => setCalendarOpen(true)}>
            <CalendarIcon />
          </button>
        </div>
        {calendarOpen && (
          <CalendarDialog dates={dates} day={day} marked={pickedOn}
            onPick={chooseDay} onClose={() => setCalendarOpen(false)} />
        )}
        {noOpenTimes && <Waitlist key={day} machineId={machineId} date={day} />}
      </section>
      <section className="booking-times">
        <h2>Start time · {pickLabel.format(dateLabelInstant(day))}</h2>
        <div className="booking-options">
          {dayStarts.map((start) => {
            const held = ready && inCart(start)
            const open = openAt(start)
            const selected = chosen.includes(start)
            // Once every place left is picked, only picked times stay clickable.
            const unavailable = !selected && (clashes(start) || (!existing && chosen.length >= Math.max(room, 1)))
            const finishing = washers.filter((washer) => washer.end_at === start)
            const handoff = machine.type === 'dryer' && finishing.length > 0
            return (
              <button key={start} className={selected ? 'selected' : ''} aria-pressed={selected}
                disabled={saving || !ready || !open || unavailable} onClick={() => toggle(start)}>
                {cycleTime.format(new Date(start))}
                {held ? <span className="booking-slot-label">In cart</span>
                  : ready && known.get(start) === false ? <span className="booking-slot-label">Unavailable</span>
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
          <h2>{chosen.length > 1 ? `Selected cycles (${chosen.length})` : 'Selected cycle'}</h2>
          {chosen.length ? (
            <ul className="booking-picks">
              {chosen.map((start) => (
                <li key={start}>
                  <span>
                    <strong>{pickLabel.format(new Date(start))}</strong>
                    {cycleTime.formatRange(new Date(start), endOf(start))}
                  </span>
                  {!existing && (
                    <button type="button" aria-label={'Remove ' + pickLabel.format(new Date(start)) + ' ' +
                      cycleTime.format(new Date(start))} disabled={saving} onClick={() => toggle(start)}>×</button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p>{existing ? 'Select a start time' : 'Select one or more start times'}</p>}
          {chosen.length > 1 && <p>{money.format(chosen.length * Number(machine.cost))} total</p>}
          <p className="booking-summary-note" role={full ? 'status' : undefined}>
            {full ? 'You’ve reached your booking limit, so you can look at times but not book more.'
              : cart.expired ? 'Check availability in your cart to hold this time.'
              : items.length ? 'All machines share the same timer.'
                : 'Your 5-minute hold starts when you add the first machine.'}
          </p>
        </section>
        {error && <p className="payment-notice" role="alert">{error}</p>}
        <button className="booking-continue" disabled={!canAdd || saving} onClick={add}
          data-added={addedToCart || undefined}>
          {addedToCart ? <ManagerIcon name="check" /> : !existing && !full && <CartIcon />}
          {addedToCart ? 'Added to cart' : saving ? 'Saving…' : full ? 'Booking limit reached' : action}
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
