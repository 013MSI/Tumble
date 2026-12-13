import { useEffect, useRef, useState } from 'react'
import { cancelResidentBooking, getCancellationQuote } from './api'
import { notifyBookingUpdate } from './bookingUpdates'
import { buildingFormat } from './buildingTime'
import { cycleTime as timeFormat, machineLabel, money as amountFormat } from './cart'
import { cancellationLabel, cancellationMessage, sameBookingIds } from './historyRecords'

const dateFormat = buildingFormat({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

// Shows the refund quote and cancels on confirmation. Used by Book and History.
// Set `changed` when a listed booking can no longer be cancelled; the dialog then
// closes and calls onClose(true). `keepNote` says what stays booked, if anything.
function CancelBookingDialog({ bookings, scope, keepNote, changed, onCancelled, onClose }) {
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

    getCancellationQuote(bookingId, scope)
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
  }, [bookingId, bookings, scope, quoteAttempt])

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
      const { bookings: updated } = await cancelResidentBooking(
        bookingId, quote.refund_total, quote.bookings.map(item => item.booking_id),
        quote.points_refund_total, scope,
      )
      onCancelled(updated, cancellationMessage(updated, quote.points_refund_total))
      notifyBookingUpdate()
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
          {scope === 'booking' ? 'Cancel ' + machineLabel(bookings[0]) : cancellationLabel(bookings.length)}?
        </h2>

        <p id="booking-cancel-description">
          {multiple
            ? 'Cancelling this checkout releases every time slot listed below.'
            : keepNote || 'This reservation will be cancelled and its time slot released.'}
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

export default CancelBookingDialog
