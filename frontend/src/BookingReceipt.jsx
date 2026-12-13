import { useEffect, useRef, useState } from 'react'
import { getResidentHistory } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { buildingDate, buildingFormat } from './buildingTime'
import { outageReason, receiptDetails } from './historyRecords'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

const dateFormat = buildingFormat({ dateStyle: 'full' })
const timeFormat = buildingFormat({ hour: 'numeric', minute: '2-digit' })
const amountFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const statusLabels = { booked: 'Booked', cancelled: 'Cancelled', completed: 'Completed', forfeited: 'Forfeited' }

export function BookingSummary({ bookings, isReceipt = false }) {
  return (
    <section className="payment-summary" aria-label={isReceipt ? 'Booking details' : 'Selected cycles'}>
      {bookings.map((booking, index) => {
        // A checkout can cover several days. Each new day gets its own heading.
        const newDay = index === 0 || buildingDate(bookings[index - 1].start_at) !== buildingDate(booking.start_at)
        const start = new Date(booking.start_at)
        const end = new Date(booking.end_at)
        const duration = Math.round((end - start) / 60000)
        const refund = Number(booking.cancellation?.refund_amount)
        const pointsReturned = booking.cancellation?.points_returned || 0
        const refunds = [
          refund > 0 && amountFormat.format(refund) + ' refunded',
          pointsReturned > 0 && pointsReturned.toLocaleString() + ' Tumble Points returned',
        ].filter(Boolean).join(' · ')
        const reason = outageReason(booking)

        return (
          <div className="payment-machine" key={booking.machine_id + '@' + booking.start_at}>
            {index > 0 && <hr className="payment-separator" />}
            {newDay && <h2 className="payment-date">{dateFormat.format(new Date(booking.start_at))}</h2>}
            <div className="payment-machine-heading">
              <h3>{booking.machine_type === 'dryer' ? 'Dryer' : 'Washer'} {booking.machine_id}</h3>
              <span>{amountFormat.format(booking.amount)}</span>
            </div>
            <p>{timeFormat.formatRange(start, end)} · {duration} min</p>
            {isReceipt && <p>Booking #{booking.booking_id} · {statusLabels[booking.status]}</p>}
            {isReceipt && (reason || refunds) && (
              <p>{reason}{reason && refunds && ' · '}{refunds}</p>
            )}
          </div>
        )
      })}
    </section>
  )
}

function BookingReceipt({ receipt, paidWith, onUnavailable }) {
  const heading = useRef(null)
  const [details, setDetails] = useState(null)
  const verified = details !== null
  const [error, setError] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)

  useEffect(() => {
    let mounted = true
    let requestId = 0

    async function verify() {
      const id = ++requestId
      try {
        const history = await getResidentHistory()
        if (!mounted || id !== requestId) return

        const current = receiptDetails(receipt, history.bookings)
        if (!current) {
          onUnavailable()
          return
        }
        setError(null)
        setDetails(current)
      } catch (failure) {
        if (mounted && id === requestId) setError(failure)
      }
    }

    void verify()
    const unsubscribe = subscribeToBookingUpdates(verify)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [receipt, onUnavailable, requestVersion])

  useEffect(() => {
    heading.current?.focus()
  }, [verified])

  if (!verified || error) {
    return (
      <main className="signup-page payment-page">
        <ResidentHeader />
        <section className="signup-intro">
          <h1>Booking receipt</h1>
          {error ? (
            <>
              <p className="form-message" role="alert">{error.message}</p>
              {error.status === 401 ? <a href="/login">Log in again</a> : (
                <button
                  className="history-book-button"
                  type="button"
                  onClick={() => {
                    setError(null)
                    setDetails(null)
                    setRequestVersion((version) => version + 1)
                  }}
                >
                  Try again
                </button>
              )}
            </>
          ) : <p role="status">Checking your booking…</p>}
        </section>
        <ResidentNav active="book" />
      </main>
    )
  }

  const { bookings, refundedCents, netCents } = details
  const cancelled = bookings.filter(booking => booking.status === 'cancelled')
  const confirmed = bookings.every(booking => booking.status === 'booked')
  const linkedBooking = cancelled[0] ?? bookings[0]

  return (
    <main className="signup-page payment-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1 ref={heading} tabIndex={-1}>{confirmed ? 'Booking confirmed' : 'Booking receipt'}</h1>
        <p role="status">{cancelled.length
          ? cancelled.length === bookings.length ? 'This checkout was cancelled.'
            : `${cancelled.length} of ${bookings.length} bookings cancelled.`
          : 'Your simulated payment is complete.'}</p>
      </section>

      <BookingSummary bookings={bookings} isReceipt />

      <div className="checkout-aside">
        <section className="payment-total">
          <div className="payment-total-row">
            <span>{refundedCents ? 'Net paid' : 'Total paid'}</span>
            <strong>{amountFormat.format(netCents / 100)}</strong>
          </div>
          {receipt.points_redeemed > 0 && (
            <p>{receipt.points_redeemed.toLocaleString()} Tumble Points applied
              (−{amountFormat.format(receipt.points_redeemed / 100)}).</p>
          )}
          {refundedCents > 0 && (
            <p>{amountFormat.format(receipt.cash_paid ?? receipt.total)} paid · {amountFormat.format(refundedCents / 100)} refunded</p>
          )}
          <p>{paidWith ? 'Simulated payment with ' + paidWith + '.' : 'Simulated payment.'}</p>
        </section>

        <a
          className="payment-history-link"
          href={'/history?booking=' + encodeURIComponent(linkedBooking.booking_id)}
        >
          View booking and payment history
        </a>
      </div>

      <ResidentNav active="book" />
    </main>
  )
}

export default BookingReceipt
