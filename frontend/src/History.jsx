import { useEffect, useRef, useState } from 'react'
import { getResidentHistory } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { buildingDate, buildingFormat } from './buildingTime'
import { cycleTime as timeFormat, machineLabel, money as amountFormat } from './cart'
import CancelBookingDialog from './CancelBookingDialog'
import {
  bookingAmount, bookingFilters, bookingSections, bookingStatus, cancellationLabel, outageReason, paymentFilters,
} from './historyRecords'
import MachineIcon from './MachineIcon'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

const shortDate = buildingFormat({ month: 'short', day: 'numeric' })

const statusLabels = {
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

// One dropdown for both kinds of filter: what happened to the booking, and
// what happened to the payment.
function HistoryFilter({ value, onChange }) {
  return (
    <label className="history-filter">
      <span>Show</span>
      <select className="history-select" value={value} onChange={event => onChange(event.target.value)}>
        <option value="all">Everything</option>
        <optgroup label="Booking">
          {bookingFilters.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
        </optgroup>
        <optgroup label="Payment">
          {paymentFilters.map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
        </optgroup>
      </select>
    </label>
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

function HistoryDetails({ record, linkedBookingId, now, onCancel }) {
  const single = record.bookings.length === 1
  const showDate = buildingDate(record.date) !== buildingDate(record.end)

  return (
    <>
      {record.bookings.map(booking => {
        const { booking_id, payment, cancellation } = booking
        const start = new Date(booking.start_at)
        const end = new Date(booking.end_at)
        const highlighted = String(booking_id) === linkedBookingId
        const amount = bookingAmount(booking)
        const showRefund = cancellation && payment?.paid_at
        const reason = outageReason(booking)
        const cancelOne = record.cancelEach.includes(booking)
        const pointsReturned = cancellation?.points_returned > 0 && (
          cancellation.points_returned.toLocaleString() + ' Tumble Points returned'
        )

        return (
          <div
            className={single ? 'history-line history-single' : 'history-line'}
            key={booking_id}
            role="group"
            aria-label={machineLabel(booking) + ', booking #' + booking_id}
            id={'booking-' + booking_id}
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
                {pointsReturned && <span>{pointsReturned}</span>}
              </>
            ) : (
              <>
                <span className="history-line-machine">
                  <strong>{machineLabel(booking)}</strong>
                  <small>Booking #{booking_id}{amount.amountLabel && ' · Payment #' + payment.payment_id}</small>
                </span>
                <span className="history-line-time">
                  {showDate && <small>{shortDate.format(start)}</small>}
                  {timeFormat.formatRange(start, end)}
                </span>
                <span className="history-line-status">
                  {statusLabels[bookingStatus(booking, now)]}
                  {reason && <small>{reason}</small>}
                  {showRefund && Number(cancellation.refund_percent) < 100 && (
                    <small>{cancellation.refund_percent}% of {amountFormat.format(Number(payment.cash_amount ?? payment.amount))}</small>
                  )}
                  {pointsReturned && <small>{pointsReturned}</small>}
                </span>
                <HistoryAmount amountCents={amount.amountCents} amountLabel={amount.amountLabel} />
                {cancelOne && (
                  <button type="button" className="history-line-cancel"
                    aria-label={'Cancel only ' + machineLabel(booking)}
                    onClick={event => onCancel([booking], event.currentTarget, 'booking')}>
                    Cancel
                  </button>
                )}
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

function HistoryRecords({ sections, linkedBookingId, now, onCancel }) {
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
            const linked = record.bookings.some(b => String(b.booking_id) === linkedBookingId)
            const open = expanded[record.key] ?? linked
            return (
              <HistoryRow
                key={record.key}
                record={record}
                expanded={open}
                onToggle={() => setExpanded(prev => ({ ...prev, [record.key]: !open }))}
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

function mergeHistory(current, updates) {
  const byId = new Map(current.map((booking) => [booking.booking_id, booking]))
  for (const booking of updates) byId.set(booking.booking_id, booking)
  return [...byId.values()].sort((first, second) => second.start_at.localeCompare(first.start_at)
    || second.booking_id - first.booking_id)
}

function History() {
  const [filter, setFilter] = useState('all')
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

  useEffect(() => {
    if (!linkedBookingId || focusedBooking.current === linkedBookingId) return

    const line = document.getElementById('booking-' + linkedBookingId)
    if (!line) return

    focusedBooking.current = linkedBookingId
    line.focus({ preventScroll: true })
    line.scrollIntoView({ block: 'nearest' })
  }, [history, linkedBookingId])

  useEffect(() => {
    if (cancellationNotice && !cancellation) notice.current?.focus()
  }, [cancellation, cancellationNotice])

  function openCancellation(group, trigger, scope = 'checkout') {
    cancellationTrigger.current = trigger
    setCancellationNotice('')
    setCancellation({ bookings: group, scope })
  }

  function closeCancellation(changed) {
    setCancellation(null)
    if (changed) {
      setCancellationNotice('Your bookings changed. Review the updated reservations before cancelling.')
      setRequestVersion(version => version + 1)
    }
    cancellationTrigger.current?.focus()
  }

  function finishCancellation(updated, message) {
    historyRequestId.current += 1
    setHistory((previous) => ({
      bookings: mergeHistory(previous?.bookings ?? [], updated),
    }))
    setCancellationNotice(message)
  }

  const bookings = history?.bookings ?? []
  const now = new Date()
  const sections = bookingSections(bookings, filter, now)

  return (
    <main className="signup-page history-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Your history</h1>
      </section>

      <div className="history-toolbar">
        <HistoryFilter value={filter} onChange={setFilter} />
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
            linkedBookingId={linkedBookingId}
            onCancel={openCancellation}
          />
        ) : (
          <div className="history-records history-empty" role="status">
            {filter === 'all' ? 'No bookings yet.' : (
              <>
                Nothing matches this filter.
                <button type="button" onClick={() => setFilter('all')}>Show everything</button>
              </>
            )}
          </div>
        )
      )}

      {cancellation && (
        <CancelBookingDialog
          bookings={cancellation.bookings}
          scope={cancellation.scope}
          keepNote={cancellation.scope === 'booking' && bookings.some(row =>
            row.checkout_id && row.checkout_id === cancellation.bookings[0].checkout_id &&
            row.booking_id !== cancellation.bookings[0].booking_id
          ) && 'Only this machine is cancelled. The rest of your checkout stays booked.'}
          changed={cancellation.bookings.some(item => !bookings.some(row =>
            row.booking_id === item.booking_id && row.status === 'booked'
          ))}
          onCancelled={finishCancellation}
          onClose={closeCancellation}
        />
      )}

      <ResidentNav active="history" />
    </main>
  )
}

export default History
