import { useEffect, useRef, useState } from 'react'
import {
  cancelResidentBooking,
  getCancellationQuote,
  getResidentHistory,
} from './api'
import { notifyBookingUpdate, subscribeToBookingUpdates } from './bookingUpdates'
import { buildingDate, buildingFormat } from './buildingTime'
import { cycleTime as timeFormat, machineLabel, money as amountFormat } from './cart'
import { bookingAmount, bookingSections, bookingStatus, outageReason, paymentSections, sameBookingIds } from './historyRecords'
import MachineIcon from './MachineIcon'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

const dateFormat = buildingFormat({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
const shortDate = buildingFormat({ month: 'short', day: 'numeric' })

const statusLabels = {
  all: 'All',
  upcoming: 'Upcoming',
  active: 'Active',
  booked: 'Booked',
  completed: 'Completed',
  cancelled: 'Cancelled',
  forfeited: 'Forfeited',
  mixed: 'Mixed',
  paid: 'Paid',
  pending: 'Pending',
  refunded: 'Refunded',
  no_refund: 'No refund',
}

const bookingFilters = ['all', 'upcoming', 'completed', 'cancelled', 'forfeited']
const paymentFilters = ['all', 'paid', 'refunded', 'pending', 'no_refund']

function cancellationLabel(count) {
  return count === 1 ? 'Cancel booking' : `Cancel all ${count} bookings`
}

function HistoryFilters({ showPayments, value, onChange }) {
  const options = showPayments ? paymentFilters : bookingFilters
  const label = showPayments ? 'Payment status' : 'Booking status'
  return (
    <>
      <div className="history-filters" role="group" aria-label={label}>
        {options.map(status => (
          <button
            key={status}
            type="button"
            aria-pressed={value === status}
            onClick={() => onChange(status)}
          >
            {statusLabels[status]}
          </button>
        ))}
      </div>
      <select
        className="history-select"
        aria-label={label}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        {options.map(status => (
          <option key={status} value={status}>
            {status === 'all' ? 'All statuses' : statusLabels[status]}
          </option>
        ))}
      </select>
    </>
  )
}

function MachineSummary({ bookings }) {
  const washers = bookings.filter(booking => booking.machine_type === 'washer').length
  const dryers = bookings.length - washers
  const counts = []
  if (washers) counts.push(washers === 1 ? '1 washer' : washers + ' washers')
  if (dryers) counts.push(dryers === 1 ? '1 dryer' : dryers + ' dryers')

  return (
    <span className="history-machines">
      <span className="history-icons">
        {washers > 0 && <MachineIcon type="washer" />}
        {dryers > 0 && <MachineIcon type="dryer" />}
      </span>
      {bookings.length === 1 ? machineLabel(bookings[0]) : counts.join(', ')}
    </span>
  )
}

function HistoryAmount({ amountCents, amountLabel }) {
  return (
    <span className="history-amount">
      {amountCents != null && amountFormat.format(amountCents / 100)}
      {amountLabel && <small>{amountLabel}</small>}
      {amountCents == null && !amountLabel && '—'}
    </span>
  )
}

function HistoryDetails({ record, showPayments, linkedBookingId, now, onCancel }) {
  const single = !showPayments && record.bookings.length === 1
  const showDate = showPayments || buildingDate(record.date) !== buildingDate(record.end)

  return (
    <>
      {record.bookings.map(booking => {
        const { booking_id, payment, cancellation } = booking
        const start = new Date(booking.start_at)
        const end = new Date(booking.end_at)
        const highlighted = !showPayments && String(booking_id) === linkedBookingId
        const amount = bookingAmount(booking, showPayments ? record.status : undefined)
        const showRefund = cancellation && payment?.paid_at && (!showPayments || record.status !== 'paid')
        const reason = (!showPayments || showRefund) && outageReason(booking)

        return (
          <div
            className={single ? 'history-line history-single' : 'history-line'}
            key={booking_id}
            role="group"
            aria-label={machineLabel(booking) + ', booking #' + booking_id}
            id={showPayments ? undefined : 'booking-' + booking_id}
            data-highlighted={highlighted || undefined}
            tabIndex={highlighted ? -1 : undefined}
          >
            {single ? (
              <>
                <strong>Booking #{booking_id}</strong>
                {amount.amountLabel && <span>Payment #{payment.payment_id}</span>}
                {reason && <span>{reason}</span>}
                {showRefund && (
                  <span>{cancellation.refund_percent}% refund on {amountFormat.format(Number(payment.cash_amount ?? payment.amount))}</span>
                )}
              </>
            ) : (
              <>
                <span className="history-line-machine">
                  <strong>{machineLabel(booking)}</strong>
                  <small>Booking #{booking_id}</small>
                </span>
                <span className="history-line-time">
                  {showDate && <small>{shortDate.format(start)}</small>}
                  {timeFormat.formatRange(start, end)}
                </span>
                <span className="history-line-status">
                  {showPayments ? 'Payment #' + payment.payment_id : statusLabels[bookingStatus(booking, now)]}
                  {reason && <small>{reason}</small>}
                  {showRefund && Number(cancellation.refund_percent) < 100 && (
                    <small>{cancellation.refund_percent}% of {amountFormat.format(Number(payment.cash_amount ?? payment.amount))}</small>
                  )}
                </span>
                <HistoryAmount amountCents={amount.amountCents} amountLabel={showPayments ? null : amount.amountLabel} />
              </>
            )}
          </div>
        )
      })}
      {record.canCancel && (
        <div className="history-actions">
          <button type="button" onClick={event => onCancel(record.cancelBookings, event.currentTarget)}>
            {record.cancelBookings.length === record.bookings.length
              ? cancellationLabel(record.cancelBookings.length)
              : record.cancelBookings.length === 1
                ? 'Cancel ' + machineLabel(record.cancelBookings[0])
                : `Cancel remaining ${record.cancelBookings.length} bookings`}
          </button>
        </div>
      )}
    </>
  )
}

function HistoryRow({ record, expanded, onToggle, ...details }) {
  const { date, end, status, bookings, key } = record
  const sameDay = !end || buildingDate(date) === buildingDate(end)
  const time = !end ? timeFormat.format(date) : sameDay
    ? timeFormat.formatRange(date, end)
    : timeFormat.format(date) + ' – ' + timeFormat.format(end)

  return (
    <li>
      <button
        type="button"
        className="history-row"
        aria-expanded={expanded}
        aria-controls={'details-' + key}
        onClick={onToggle}
      >
        <span className="history-date">{sameDay ? shortDate.format(date) : shortDate.formatRange(date, end)}</span>
        <MachineSummary bookings={bookings} />
        <span className="history-time">{time}</span>
        <span className="history-status" data-status={status}>{statusLabels[status]}</span>
        <HistoryAmount amountCents={record.amountCents} amountLabel={record.amountLabel} />
        <svg className="history-chevron" aria-hidden="true" viewBox="0 0 20 20" fill="none">
          <path d="m5 8 5 5 5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div className="history-details" id={'details-' + key} hidden={!expanded}>
        {expanded && <HistoryDetails record={record} {...details} />}
      </div>
    </li>
  )
}

function HistoryRecords({ sections, showPayments, linkedBookingId, now, onCancel }) {
  const [expanded, setExpanded] = useState({})

  return sections.map(([heading, items]) => (
    <section className="history-records" key={heading}>
      <h2 className="history-month">{heading}</h2>
      <div className="history-list">
        <div className="history-columns" aria-hidden="true">
          <span>Date</span>
          <span>Machines</span>
          <span>Time</span>
          <span>Status</span>
          <span>Amount</span>
        </div>
        <ul>
          {items.map(record => {
            const linked = !showPayments && record.bookings.some(b => String(b.booking_id) === linkedBookingId)
            const open = expanded[record.key] ?? linked
            return (
              <HistoryRow
                key={record.key}
                record={record}
                expanded={open}
                onToggle={() => setExpanded(prev => ({ ...prev, [record.key]: !open }))}
                showPayments={showPayments}
                linkedBookingId={linkedBookingId}
                now={now}
                onCancel={onCancel}
              />
            )
          })}
        </ul>
      </div>
    </section>
  ))
}

function CancelBookingDialog({ bookings, changed, onConfirm, onClose }) {
  const dialog = useRef(null)
  const heading = useRef(null)
  const inFlight = useRef(false)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [quoteAttempt, setQuoteAttempt] = useState(0)
  const [quoteState, setQuoteState] = useState({
    status: 'loading',
    data: null,
    error: '',
  })

  const bookingId = bookings[0].booking_id
  const multiple = bookings.length > 1
  const quote = quoteState.data

  useEffect(() => {
    const element = dialog.current

    if (element && !element.open) {
      element.showModal()
      // Start at the list of machines even when the actions are below the fold.
      heading.current?.focus()
    }
  }, [])

  useEffect(() => {
    if (changed && !submitting) dialog.current?.close('changed')
  }, [changed, submitting])

  useEffect(() => {
    let active = true

    getCancellationQuote(bookingId)
      .then((data) => {
        if (active) {
          if (!sameBookingIds(bookings, data.bookings)) {
            dialog.current?.close('changed')
            return
          }
          setQuoteState({
            status: 'ready',
            data,
            error: '',
          })
        }
      })
      .catch((requestError) => {
        if (active) {
          if (requestError.code === 'booking_not_cancellable') {
            dialog.current?.close('changed')
            return
          }
          setQuoteState({
            status: 'error',
            data: null,
            error: requestError.message || 'Could not load refund quote.',
          })
        }
      })

    return () => {
      active = false
    }
  }, [bookingId, bookings, quoteAttempt])

  function refreshQuote() {
    setQuoteState({
      status: 'loading',
      data: null,
      error: '',
    })
    setQuoteAttempt((attempt) => attempt + 1)
  }

  async function confirm(event) {
    event.preventDefault()

    if (inFlight.current || !quote || changed) return

    inFlight.current = true
    setSubmitting(true)
    setError('')

    try {
      await onConfirm(
        bookingId, quote.refund_total, quote.bookings.map(item => item.booking_id),
        quote.points_refund_total,
      )
      dialog.current?.close()
    } catch (requestError) {
      if (requestError.code === 'booking_not_cancellable') {
        dialog.current?.close('changed')
      } else if (requestError.code === 'refund_quote_changed') {
        setError(
          'Your booking or refund changed. Review the updated quote before confirming.'
        )
        refreshQuote()
      } else {
        setError(
          requestError.message || 'Could not cancel your booking.'
        )
      }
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
      onClose={event => onClose(event.currentTarget.returnValue === 'changed')}
      onCancel={(event) => {
        if (inFlight.current) event.preventDefault()
      }}
    >
      <form onSubmit={confirm} aria-busy={submitting}>
        <h2 id="booking-cancel-heading" ref={heading} tabIndex={-1}>
          {cancellationLabel(bookings.length)}?
        </h2>

        <p id="booking-cancel-description">
          {multiple
            ? 'Cancelling this checkout releases every time slot listed below.'
            : 'This reservation will be cancelled and its time slot released.'}
        </p>

        <ul className="booking-cancel-items">
          {bookings.map((booking) => {
            const start = new Date(booking.start_at)
            const end = new Date(booking.end_at)

            return (
              <li key={booking.booking_id}>
                <strong>{machineLabel(booking)}</strong>
                <span>
                  {dateFormat.format(start)}
                  {' · '}
                  {timeFormat.formatRange(start, end)}
                </span>
              </li>
            )
          })}
        </ul>

        {quoteState.status === 'loading' && (
          <p className="booking-cancel-note" role="status">
            Calculating your refund…
          </p>
        )}

        {quoteState.status === 'error' && (
          <div className="booking-quote-error" role="alert">
            <p>{quoteState.error}</p>
            <button
              type="button"
              className="manager-secondary-button"
              onClick={refreshQuote}
            >
              Try again
            </button>
          </div>
        )}

        {quoteState.status === 'ready' && quote && (
          <>
            <div className="booking-cancel-breakdown">
              <div>
                <span>Amount paid</span>
                <strong>
                  {amountFormat.format(Number(quote.paid_total))}
                </strong>
              </div>

              <div>
                <span>Refund rate</span>
                <strong>{quote.refund_percent}%</strong>
              </div>

              <div className="booking-cancel-total">
                <span>Cash refund</span>
                <strong>
                  {amountFormat.format(Number(quote.refund_total))}
                </strong>
              </div>
              <div className="booking-cancel-total">
                <span>Points returned</span>
                <strong>{quote.points_refund_total.toLocaleString()} points</strong>
              </div>
            </div>

            <p className="booking-cancel-note">
              {Number(quote.refund_total) === 0 && quote.points_refund_total === 0
                ? 'No cash or points refund applies to this cancellation.'
                : 'The cash and points refunds above will be recorded with your cancellation.'}
            </p>
          </>
        )}

        {error && (
          <p className="booking-cancel-refund logout-error" role="alert">
            {error}
          </p>
        )}

        <div className="logout-actions">
          <button
            type="button"
            className="manager-secondary-button"
            onClick={() => dialog.current?.close()}
            disabled={submitting}
          >
            {multiple ? 'Keep all bookings' : 'Keep booking'}
          </button>

          <button
            type="submit"
            className="manager-primary-button"
            disabled={submitting || changed || quoteState.status !== 'ready'}
          >
            {submitting ? 'Cancelling…' : 'Confirm cancellation'}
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
  const [filters, setFilters] = useState({ bookings: 'all', payments: 'all' })
  const [history, setHistory] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [cancellation, setCancellation] = useState(null)
  const [cancellationNotice, setCancellationNotice] = useState('')
  const historyRequestId = useRef(0)
  const cancellationTrigger = useRef(null)
  const notice = useRef(null)
  const focusedBooking = useRef(null)
  const params = new URLSearchParams(window.location.search)
  const bookingParam = params.get('booking')
  const checkoutParam = params.get('checkout')
  const cancelled = checkoutParam && history?.bookings?.find(booking =>
    booking.checkout_id === checkoutParam && booking.status === 'cancelled'
  )
  const linkedBookingId = /^[1-9][0-9]*$/.test(bookingParam ?? '') ? bookingParam
    : cancelled ? String(cancelled.booking_id) : null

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

    const line = document.getElementById('booking-' + linkedBookingId)
    if (!line) return

    focusedBooking.current = linkedBookingId
    line.focus({ preventScroll: true })
    line.scrollIntoView({ block: 'nearest' })
  }, [history, linkedBookingId, showPayments])

  useEffect(() => {
    if (cancellationNotice && !cancellation) notice.current?.focus()
  }, [cancellation, cancellationNotice])

  function openCancellation(group, trigger) {
    cancellationTrigger.current = trigger
    setCancellationNotice('')
    setCancellation(group)
  }

  function closeCancellation(changed) {
    setCancellation(null)
    if (changed) {
      setCancellationNotice('Your bookings changed. Review the updated reservations before cancelling.')
      setRequestVersion(version => version + 1)
    }
    cancellationTrigger.current?.focus()
  }

  async function confirmCancellation(bookingId, expectedRefundTotal, expectedBookingIds, expectedPointsRefundTotal) {
    const { bookings: updated } = await cancelResidentBooking(
      bookingId,
      expectedRefundTotal,
      expectedBookingIds,
      expectedPointsRefundTotal
    )

    historyRequestId.current += 1

    setHistory((previous) => ({
      bookings: mergeHistory(previous?.bookings ?? [], updated),
    }))

    const refundCents = updated.reduce(
      (total, booking) =>
        total +
        Math.round(Number(booking.cancellation?.refund_amount ?? 0) * 100),
      0
    )

    const cancelled = updated.length === 1
      ? 'Booking cancelled.'
      : `${updated.length} bookings cancelled.`

    const refundMessage = refundCents > 0
      ? ` ${amountFormat.format(refundCents / 100)} simulated refund recorded.`
      : ' No refund issued.'

    const pointsMessage = expectedPointsRefundTotal > 0
      ? ` ${expectedPointsRefundTotal.toLocaleString()} points returned.`
      : ''
    setCancellationNotice(cancelled + refundMessage + pointsMessage)
    notifyBookingUpdate()
  }

  const bookings = history?.bookings ?? []
  const now = new Date()
  const filter = filters[activeTab]
  const sections = showPayments ? paymentSections(bookings, filter) : bookingSections(bookings, filter, now)

  function setFilter(value) {
    setFilters(previous => ({ ...previous, [activeTab]: value }))
  }

  return (
    <main className="signup-page history-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Your history</h1>
      </section>

      <div className="history-toolbar">
        <div className="history-tabs" role="group" aria-label="History type">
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
        <HistoryFilters showPayments={showPayments} value={filter} onChange={setFilter} />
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

      {history?.bookings && (
        sections.length ? (
          <HistoryRecords
            sections={sections}
            now={now}
            showPayments={showPayments}
            linkedBookingId={linkedBookingId}
            onCancel={openCancellation}
          />
        ) : (
          <div className="history-records history-empty" role="status">
            {filter === 'all' ? `No ${activeTab} yet.` : (
              <>
                No {activeTab} match this filter.
                <button type="button" onClick={() => setFilter('all')}>Show all {activeTab}</button>
              </>
            )}
          </div>
        )
      )}

      {cancellation && (
        <CancelBookingDialog
          bookings={cancellation}
          changed={cancellation.some(item => !bookings.some(row =>
            row.booking_id === item.booking_id && row.status === 'booked'
          ))}
          onConfirm={confirmCancellation}
          onClose={closeCancellation}
        />
      )}

      <ResidentNav active="history" />
    </main>
  )
}

export default History
