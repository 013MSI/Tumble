import { useEffect, useRef, useState } from 'react'
import { cancelResidentBooking, getResidentHistory } from './api'
import { notifyBookingUpdate, subscribeToBookingUpdates } from './bookingUpdates'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
const dateFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const amountFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const statusLabels = {
  booked: 'Booked',
  completed: 'Completed',
  cancelled: 'Cancelled',
  forfeited: 'Forfeited',
  paid: 'Paid',
  pending: 'Pending',
  refunded: 'Refunded',
}

function machineLabel(booking) {
  return (booking.machine_type === 'dryer' ? 'Dryer ' : 'Washer ') + booking.machine_id
}

function listedPayment(booking) {
  if (booking.status === 'cancelled' && booking.payment?.status === 'pending') return null
  return booking.payment
}

function cancellationGroups(bookings, now) {
  const groups = new Map()
  for (const booking of bookings) {
    const key = booking.checkout_id ?? booking.booking_id
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(booking)
  }

  const actions = new Map()
  for (const group of groups.values()) {
    if (group.every((booking) => booking.status === 'booked' && new Date(booking.start_at) > now)) {
      group.sort((first, second) => first.start_at.localeCompare(second.start_at)
        || first.booking_id - second.booking_id)
      actions.set(group[0].booking_id, group)
    }
  }
  return actions
}

function bookingSections(bookings) {
  const active = []
  const past = []
  const now = new Date()
  const actions = cancellationGroups(bookings, now)

  for (const booking of bookings) {
    const start = new Date(booking.start_at)
    const end = new Date(booking.end_at)
    const section = booking.status === 'booked' && end > now ? active : past

    section.push({
      key: booking.booking_id,
      title: machineLabel(booking),
      status: booking.status,
      paymentStatus: listedPayment(booking)?.status,
      cancellation: actions.get(booking.booking_id),
      date: start,
      detail: timeFormat.formatRange(start, end),
      reference: 'Booking #' + booking.booking_id,
    })
  }

  // Booking IDs reflect creation order, independent of the selected time slot.
  active.sort((first, second) => second.key - first.key)
  return [
    ['Active and upcoming bookings', active],
    ['Past and cancelled bookings', past],
  ].filter(([, records]) => records.length)
}

function paymentRecords(bookings) {
  const groups = new Map()

  for (const booking of bookings) {
    const payment = listedPayment(booking)
    if (!payment) continue

    const key = booking.checkout_id
      ? 'checkout-' + booking.checkout_id + '-' + payment.status
      : 'payment-' + payment.payment_id
    const date = new Date(payment.paid_at ?? booking.start_at)
    const group = groups.get(key) ?? {
      key,
      date,
      status: payment.status,
      datePrefix: payment.paid_at ? 'Paid ' : 'Scheduled for ',
      totalCents: 0,
      bookings: [],
    }
    if (date > group.date) {
      group.date = date
      group.datePrefix = payment.paid_at ? 'Paid ' : 'Scheduled for '
    }
    group.totalCents += Math.round(Number(payment.amount) * 100)
    group.bookings.push(booking)
    groups.set(key, group)
  }

  return [...groups.values()]
    .sort((first, second) => second.date - first.date)
    .map((group) => {
      const ordered = group.bookings.sort((first, second) =>
        first.start_at.localeCompare(second.start_at)
      )
      const references = ordered.map((booking) => '#' + booking.booking_id).join(', ')
      return {
        key: group.key,
        title: amountFormat.format(group.totalCents / 100),
        status: group.status,
        date: group.date,
        datePrefix: group.datePrefix,
        detail: ordered.map(machineLabel).join(' + '),
        reference: (ordered.length === 1 ? 'Booking ' : 'Bookings ') + references,
      }
    })
}

function groupByMonth(records) {
  const months = new Map()
  for (const record of records) {
    const month = monthFormat.format(record.date)
    if (!months.has(month)) months.set(month, [])
    months.get(month).push(record)
  }
  return [...months]
}

function HistoryRecords({ sections, showPayments, linkedBookingId, onCancel }) {
  return (
    <div aria-live="polite">
      {sections.map(([heading, items]) => (
        <section className="history-records" key={heading}>
          <h2 className="history-month">{showPayments ? heading.toUpperCase() : heading}</h2>
          <div className="history-list">
            {items.map((record) => {
              const highlighted = !showPayments && String(record.key) === linkedBookingId
              return (
                <article
                  className="history-card"
                  key={record.key}
                  id={showPayments ? undefined : 'booking-' + record.key}
                  data-highlighted={highlighted || undefined}
                  tabIndex={highlighted ? -1 : undefined}
                  aria-label={highlighted ? record.reference + ', ' + record.title : undefined}
                >
                  <div className="history-card-heading">
                    <h3 className={showPayments ? 'history-amount' : undefined}>{record.title}</h3>
                    <span className="history-status" data-status={record.status}>
                      {statusLabels[record.status]}
                    </span>
                  </div>
                  <p className="history-date">
                    {record.datePrefix}{dateFormat.format(record.date)}
                  </p>
                  <p className="history-detail">{record.detail}</p>
                  <p className="history-detail">
                    <span>{record.reference}</span>
                    {record.paymentStatus && ' · ' + statusLabels[record.paymentStatus]}
                  </p>
                  {record.cancellation && (
                    <button
                      type="button"
                      className="manager-secondary-button history-cancel-button"
                      onClick={(event) => onCancel(record.cancellation, event.currentTarget)}
                    >
                      {record.cancellation.length === 1 ? 'Cancel booking' : 'Cancel both bookings'}
                    </button>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

function CancelBookingDialog({ bookings, onConfirm, onClose }) {
  const dialog = useRef(null)
  const keepButton = useRef(null)
  const inFlight = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const paired = bookings.length > 1
  const paid = bookings.filter((booking) => booking.payment?.status === 'paid')
  const refundCents = paid.reduce((total, booking) =>
    total + Math.round(Number(booking.payment.amount) * 100), 0)
  const heading = paired ? 'Cancel both bookings' : 'Cancel booking'

  useEffect(() => {
    if (!dialog.current.open) {
      dialog.current.showModal()
      keepButton.current.focus()
    }
  }, [])

  async function confirm(event) {
    event.preventDefault()
    if (inFlight.current) return

    inFlight.current = true
    setSubmitting(true)
    setError('')
    try {
      await onConfirm(bookings[0].booking_id)
      dialog.current?.close()
    } catch (error) {
      setError(error.message || 'Could not cancel your booking.')
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="logout-dialog booking-cancel-dialog"
      aria-labelledby="booking-cancel-heading"
      aria-describedby="booking-cancel-description"
      onClose={onClose}
      onCancel={(event) => {
        if (inFlight.current) event.preventDefault()
      }}
    >
      <form onSubmit={confirm} aria-busy={submitting}>
        <h2 id="booking-cancel-heading">{heading}?</h2>
        <p id="booking-cancel-description">
          {paired ? 'Both reservations will be cancelled.' : 'This time slot will become available.'}
        </p>
        <ul className="booking-cancel-items">
          {bookings.map((booking) => {
            const start = new Date(booking.start_at)
            const end = new Date(booking.end_at)
            return (
              <li key={booking.booking_id}>
                <strong>{machineLabel(booking)}</strong>
                <span>{dateFormat.format(start)} · {timeFormat.formatRange(start, end)}</span>
              </li>
            )
          })}
        </ul>

        {paid.length > 0 && (
          <p className="booking-cancel-refund">
            A simulated refund of {amountFormat.format(refundCents / 100)} will be recorded.
          </p>
        )}

        {error && <p className="booking-cancel-refund logout-error" role="alert">{error}</p>}

        <div className="logout-actions">
          <button
            ref={keepButton}
            type="button"
            className="manager-secondary-button"
            onClick={() => dialog.current.close()}
            disabled={submitting}
          >
            {paired ? 'Keep bookings' : 'Keep booking'}
          </button>
          <button type="submit" className="manager-primary-button" disabled={submitting}>
            {submitting ? 'Cancelling…' : heading}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function mergeHistory(current, updates) {
  const byId = new Map(current.map((booking) => [booking.booking_id, booking]))
  for (const booking of updates) byId.set(booking.booking_id, booking)
  return [...byId.values()].sort((first, second) => second.start_at.localeCompare(first.start_at)
    || second.booking_id - first.booking_id)
}

function History() {
  const [activeTab, setActiveTab] = useState('bookings')
  const [history, setHistory] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [cancellation, setCancellation] = useState(null)
  const [cancellationNotice, setCancellationNotice] = useState('')
  const historyRequestId = useRef(0)
  const cancellationTrigger = useRef(null)
  const notice = useRef(null)
  const focusedBooking = useRef(null)
  const bookingParam = new URLSearchParams(window.location.search).get('booking')
  const linkedBookingId = /^[1-9][0-9]*$/.test(bookingParam ?? '') ? bookingParam : null

  useEffect(() => {
    let mounted = true

    async function refresh() {
      const id = ++historyRequestId.current
      try {
        const { bookings } = await getResidentHistory()
        if (mounted && id === historyRequestId.current) setHistory({ bookings })
      } catch (error) {
        if (mounted && id === historyRequestId.current) {
          setHistory((previous) => error.status === 401 ? { error } : { ...previous, error })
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

  const showPayments = activeTab === 'payments'

  useEffect(() => {
    if (showPayments || !linkedBookingId || focusedBooking.current === linkedBookingId) return

    const card = document.getElementById('booking-' + linkedBookingId)
    if (!card) return

    focusedBooking.current = linkedBookingId
    card.focus({ preventScroll: true })
    card.scrollIntoView({ block: 'nearest' })
  }, [history, linkedBookingId, showPayments])

  useEffect(() => {
    if (cancellationNotice && !cancellation) notice.current?.focus()
  }, [cancellation, cancellationNotice])

  function openCancellation(group, trigger) {
    cancellationTrigger.current = trigger
    setCancellationNotice('')
    setCancellation(group)
  }

  function closeCancellation() {
    setCancellation(null)
    cancellationTrigger.current?.focus()
  }

  async function confirmCancellation(bookingId) {
    const { bookings: updated } = await cancelResidentBooking(bookingId)
    // A history fetch started before cancellation may still return the old booking state.
    historyRequestId.current += 1
    setHistory((previous) => ({ bookings: mergeHistory(previous?.bookings ?? [], updated) }))
    const cancelled = updated.length === 1 ? 'Booking cancelled.' : 'Bookings cancelled.'
    const refunded = updated.some((booking) => booking.payment?.status === 'refunded')
    setCancellationNotice(cancelled + (refunded ? ' Simulated refund recorded.' : ''))
    notifyBookingUpdate()
  }

  const bookings = history?.bookings ?? []
  const sections = showPayments ? groupByMonth(paymentRecords(bookings)) : bookingSections(bookings)

  return (
    <main className="signup-page history-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Your history</h1>
      </section>

      <div className="history-tabs" aria-label="History type">
        <button
          type="button"
          className={!showPayments ? 'selected' : ''}
          aria-pressed={!showPayments}
          onClick={() => setActiveTab('bookings')}
        >
          Bookings
        </button>

        <button
          type="button"
          className={showPayments ? 'selected' : ''}
          aria-pressed={showPayments}
          onClick={() => setActiveTab('payments')}
        >
          Payments
        </button>
      </div>

      {cancellationNotice && (
        <p ref={notice} className="settings-message history-records" role="status" tabIndex={-1}>
          {cancellationNotice}
        </p>
      )}

      {!history && <p className="history-records" role="status">Loading your history…</p>}

      {history?.error && (
        <div className="history-records">
          {history.error.status === 401 ? (
            <>
              <p className="form-message" role="alert">Log in to view your history.</p>
              <a className="history-book-button" href="/login">Log in</a>
            </>
          ) : (
            <>
              <p className="form-message" role="alert">{history.error.message}</p>
              <button
                type="button"
                className="history-book-button"
                onClick={() => {
                  setHistory((previous) => previous.bookings ? { bookings: previous.bookings } : null)
                  setRequestVersion((version) => version + 1)
                }}
              >
                Try again
              </button>
            </>
          )}
        </div>
      )}

      {history?.bookings && (sections.length
        ? (
          <HistoryRecords
            sections={sections}
            showPayments={showPayments}
            linkedBookingId={linkedBookingId}
            onCancel={openCancellation}
          />
        )
        : <p className="history-records" role="status">No {activeTab} yet.</p>
      )}

      {cancellation && (
        <CancelBookingDialog
          bookings={cancellation}
          onConfirm={confirmCancellation}
          onClose={closeCancellation}
        />
      )}

      <ResidentNav active="history" />
    </main>
  )
}

export default History
