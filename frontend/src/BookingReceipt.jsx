import { useEffect, useRef, useState } from 'react'
import { getResidentHistory } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'full' })
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const amountFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function BookingSummary({ bookings, confirmed = false }) {
  return (
    <section className="payment-summary" aria-label={confirmed ? 'Confirmed reservations' : 'Selected cycles'}>
      <h2 className="payment-date">{dateFormat.format(new Date(bookings[0].start_at))}</h2>
      {bookings.map((booking, index) => {
        const start = new Date(booking.start_at)
        const end = new Date(booking.end_at)
        const duration = Math.round((end - start) / 60000)

        return (
          <div className="payment-machine" key={booking.machine_id}>
            {index > 0 && <hr className="payment-separator" />}
            <div className="payment-machine-heading">
              <h3>{booking.machine_type === 'dryer' ? 'Dryer' : 'Washer'} {booking.machine_id}</h3>
              <span>{amountFormat.format(booking.amount)}</span>
            </div>
            <p>{timeFormat.formatRange(start, end)} · {duration} min</p>
            {confirmed && <p>Booking #{booking.booking_id}</p>}
          </div>
        )
      })}
    </section>
  )
}

function BookingReceipt({ receipt, onUnavailable }) {
  const { bookings, total } = receipt
  const heading = useRef(null)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)

  useEffect(() => {
    let mounted = true
    let requestId = 0
    const bookingIds = new Set(bookings.map((booking) => booking.booking_id))

    async function verify() {
      const id = ++requestId
      try {
        const history = await getResidentHistory()
        if (!mounted || id !== requestId) return

        const matches = history.bookings.filter((booking) => bookingIds.has(booking.booking_id))
        if (matches.length !== bookingIds.size || matches.some((booking) => booking.status === 'cancelled')) {
          onUnavailable()
          return
        }
        setError(null)
        setVerified(true)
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
  }, [bookings, onUnavailable, requestVersion])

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
                    setVerified(false)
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

  return (
    <main className="signup-page payment-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1 ref={heading} tabIndex={-1}>Booking confirmed</h1>
        <p>Your simulated payment is complete.</p>
      </section>

      <BookingSummary bookings={bookings} confirmed />

      <div className="checkout-aside">
        <section className="payment-total">
          <div className="payment-total-row">
            <span>Total paid</span>
            <strong>{amountFormat.format(receipt.cash_paid ?? total)}</strong>
          </div>
          {receipt.points_redeemed > 0 && (
            <p>{receipt.points_redeemed.toLocaleString()} Tumble Points applied
              (−{amountFormat.format(receipt.points_redeemed / 100)}).</p>
          )}
          <p>Simulated payment.</p>
        </section>

        <a
          className="payment-history-link"
          href={'/history?booking=' + encodeURIComponent(bookings[0].booking_id)}
        >
          View booking and payment history
        </a>
      </div>

      <ResidentNav active="book" />
    </main>
  )
}

export default BookingReceipt
