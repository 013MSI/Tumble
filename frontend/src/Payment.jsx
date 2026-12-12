import { useCallback, useEffect, useRef, useState } from 'react'
import { getMachineCatalog, getSlotAvailability, getTumblePoints, submitCheckout } from './api'
import BookingReceipt, { BookingSummary } from './BookingReceipt'
import { bookingStartAt } from './bookingTimes'
import { checkoutStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import PaymentCard from './PaymentCard'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import { prefilledTestCard, validateTestCard } from './testCard'
import { useUser } from './UserContext'

const amountFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const rejectedStatuses = [400, 403, 404, 409, 422]

async function loadReview(machineId, dryerId, startAt) {
  const [catalog, slots] = await Promise.all([
    getMachineCatalog(),
    getSlotAvailability({ machineId, dryerId, starts: [startAt] }),
  ])
  if (slots?.[0]?.available !== true) {
    throw new Error('This time is no longer available. Choose another time.')
  }

  const machineIds = dryerId === null ? [machineId] : [machineId, dryerId]
  const machines = machineIds.map((id) => catalog.machines.find((machine) => machine.machine_id === id))
  if (machines.some((machine) => !machine)) {
    throw new Error('This machine selection is unavailable. Choose a different machine.')
  }

  let start = new Date(startAt).getTime()
  let totalCents = 0
  const bookings = machines.map((machine) => {
    const end = start + machine.duration_min * 60000
    const cents = Math.round(Number(machine.cost) * 100)
    const cycle = {
      machine_id: machine.machine_id,
      machine_type: machine.type,
      start_at: new Date(start).toISOString(),
      end_at: new Date(end).toISOString(),
      amount: (cents / 100).toFixed(2),
    }
    start = end
    totalCents += cents
    return cycle
  })
  return { bookings, total: (totalCents / 100).toFixed(2) }
}

function Payment() {
  const { user } = useUser()
  const [checkoutResidentId] = useState(user.id)
  const search = window.location.search
  const params = new URLSearchParams(search)
  const machineId = Number(params.get('machine'))
  const dryerParam = params.get('dryer')
  const dryerId = !dryerParam || dryerParam === 'false' ? null : Number(dryerParam)
  const date = params.get('date')
  const time = params.get('time')
  const startAt = bookingStartAt(date, time)
  const validSelection = Number.isSafeInteger(machineId) && machineId > 0 && startAt !== null &&
    (dryerId === null || (Number.isSafeInteger(dryerId) && dryerId > 0))
  const storageKey = checkoutStorageKey(checkoutResidentId, machineId, dryerId, date, time)
  const bookingPath = '/book' + search
  const [checkout, setCheckout] = useState(() => validSelection ? readCheckout(storageKey) : null)
  const [quote, setQuote] = useState(null)
  const [quoteError, setQuoteError] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [card, setCard] = useState(prefilledTestCard)
  const [cardErrors, setCardErrors] = useState({})
  const [paymentError, setPaymentError] = useState(null)
  const [wallet, setWallet] = useState(null)
  const [pointsError, setPointsError] = useState('')
  const [usePoints, setUsePoints] = useState(false)
  const [paying, setPaying] = useState(false)
  const inFlight = useRef(false)
  const hasAttempt = Boolean(checkout?.request)
  const review = checkout?.review ?? quote
  const grossCents = Math.round(Number(review?.total ?? 0) * 100)
  const availablePoints = Math.max(0, wallet?.balance ?? 0)
  const selectedPoints = checkout?.request
    ? (checkout.request.points_to_redeem ?? 0)
    : usePoints ? Math.min(availablePoints, grossCents) : 0
  const cashCents = Math.max(0, grossCents - selectedPoints)
  const payWithPointsOnly = cashCents === 0 && grossCents > 0

  useEffect(() => {
    if (!validSelection || checkout?.receipt) return
    let active = true
    getTumblePoints().then((data) => {
      if (active) { setWallet(data); setPointsError('') }
    }).catch((error) => {
      if (active) setPointsError(error.message)
    })
    return () => { active = false }
  }, [validSelection, checkout?.receipt])

  const returnToBooking = useCallback(() => {
    saveCheckout(storageKey, null)
    window.location.replace(bookingPath)
  }, [storageKey, bookingPath])

  useEffect(() => {
    if (!validSelection || hasAttempt || checkout?.receipt) return

    let active = true
    loadReview(machineId, dryerId, startAt)
      .then((next) => { if (active) setQuote(next) })
      .catch((error) => { if (active) setQuoteError(error) })
    return () => { active = false }
  }, [validSelection, hasAttempt, checkout?.receipt, machineId, dryerId, startAt, requestVersion])

  const rejected = rejectedStatuses.includes(paymentError?.status)
  const expired = paymentError?.status === 401
  const accountChanged = paymentError?.code === 'checkout_account_changed'

  function updateCard(field, value) {
    setCard((previous) => ({ ...previous, [field]: value }))
    setCardErrors((previous) => {
      if (!previous[field] && (field !== 'number' || !previous.cvc)) return previous
      const errors = { ...previous }
      delete errors[field]
      if (field === 'number') delete errors.cvc
      return errors
    })
  }

  async function pay(event) {
    event.preventDefault()
    if (inFlight.current || !review || rejected || expired) return

    if (!hasAttempt && !payWithPointsOnly) {
      const errors = validateTestCard(card)
      const firstError = Object.keys(errors)[0]
      setCardErrors(errors)
      if (firstError) {
        const field = event.currentTarget.elements.namedItem('checkout-card-' + firstError)
        window.requestAnimationFrame(() => field?.focus())
        return
      }
    }

    inFlight.current = true
    setPaying(true)
    setPaymentError(null)
    try {
      const attempt = checkout ?? {
        request: {
          checkout_id: crypto.randomUUID(),
          machine_id: machineId,
          dryer_id: dryerId,
          start_at: startAt,
          expected_total: review.total,
          points_to_redeem: selectedPoints,
        },
        review,
      }
      setCheckout(attempt)
      saveCheckout(storageKey, attempt)
      const receipt = await submitCheckout(attempt.request, checkoutResidentId)
      if (!receipt.bookings?.length) throw new Error('The booking confirmation could not be read.')
      const confirmed = { ...attempt, receipt }
      saveCheckout(storageKey, confirmed)
      setCheckout(confirmed)
    } catch (error) {
      const keepPendingAttempt = hasAttempt && error.code === 'checkout_account_changed'
      if (!keepPendingAttempt && rejectedStatuses.includes(error.status)) saveCheckout(storageKey, null)
      setPaymentError(error)
    } finally {
      inFlight.current = false
      setPaying(false)
    }
  }

  if (checkout?.receipt?.bookings?.length) {
    return <BookingReceipt receipt={checkout.receipt} onUnavailable={returnToBooking} />
  }

  if (!review || accountChanged) {
    return (
      <main className="signup-page payment-page">
        <ResidentHeader />
        <section className="signup-intro">
          <h1>Review &amp; pay</h1>
          {accountChanged ? (
            <p className="form-message" role="alert">{paymentError.message}</p>
          ) : !validSelection ? (
            <p>Select a machine and time to continue.</p>
          ) : quoteError ? (
            <>
              <p className="form-message" role="alert">{quoteError.message}</p>
              {quoteError.status === 401 ? <a href="/login">Log in again</a> : (
                <button
                  className="history-book-button"
                  type="button"
                  onClick={() => {
                    setQuoteError(null)
                    setRequestVersion((version) => version + 1)
                  }}
                >
                  Check again
                </button>
              )}
            </>
          ) : <p role="status">Checking your booking details…</p>}
        </section>
        <a className="payment-history-link" href={bookingPath}>
          {accountChanged ? 'Review booking again' : 'Back to booking'}
        </a>
        <ResidentNav active="book" />
      </main>
    )
  }

  const formattedTotal = amountFormat.format(review.total)
  const formattedCash = amountFormat.format(cashCents / 100)
  const canChangeBooking = !hasAttempt || rejected
  const invalidFields = Object.keys(cardErrors).length
  let buttonLabel = payWithPointsOnly ? 'Confirm with points' : 'Pay ' + formattedCash
  if (paying) buttonLabel = 'Processing payment…'
  else if (hasAttempt && !rejected && !expired) buttonLabel = 'Retry payment'

  return (
    <main className="signup-page payment-page">
      <ResidentHeader />
      <section className="signup-intro">
        <h1>Review &amp; pay</h1>
        <p>{hasAttempt && !paying && !rejected && !expired
          ? 'Retry payment to check the result of your booking.'
          : 'Your reservation is confirmed when payment completes.'}</p>
      </section>

      <BookingSummary bookings={review.bookings} />
      {payWithPointsOnly ? (
        <form id="checkout-points-form" onSubmit={pay} />
      ) : (
        <PaymentCard
          card={card}
          errors={cardErrors}
          onChange={updateCard}
          onSubmit={pay}
          disabled={paying || rejected || expired}
        />
      )}

      <div className="checkout-aside">
        <section className="payment-total">
          <div className="payment-total-row">
            <span>Subtotal</span>
            <strong>{formattedTotal}</strong>
          </div>
          {availablePoints > 0 && (
            <label className="checkout-points-option">
              <input type="checkbox" checked={selectedPoints > 0}
                disabled={hasAttempt || paying || rejected || expired}
                onChange={(event) => setUsePoints(event.target.checked)} />
              <span>Use Tumble Points <small>{availablePoints.toLocaleString()} available</small></span>
            </label>
          )}
          {pointsError && <p className="checkout-points-error">Points unavailable: {pointsError}</p>}
          {selectedPoints > 0 && (
            <div className="payment-total-row checkout-points-discount">
              <span>{selectedPoints.toLocaleString()} points applied</span>
              <strong>−{amountFormat.format(selectedPoints / 100)}</strong>
            </div>
          )}
          <div className="payment-total-row checkout-points-due">
            <span>To pay</span>
            <strong>{formattedCash}</strong>
          </div>
        </section>
        <button
          className="payment-submit"
          type="submit"
          form={payWithPointsOnly ? 'checkout-points-form' : 'checkout-card-form'}
          aria-busy={paying}
          disabled={paying || rejected || expired}
        >
          {buttonLabel}
        </button>
        {invalidFields > 0 && (
          <p className="payment-notice" role="status">
            Check {invalidFields === 1 ? 'the highlighted card field' : 'the ' + invalidFields + ' highlighted card fields'}.
          </p>
        )}
        {paymentError && (
          <p className="payment-notice" role="alert">
            {paymentError.code === 'price_changed'
              ? 'The total changed. Return to booking to review the new price.'
              : paymentError.message}
            {expired && <> <a href="/login">Log in again</a></>}
          </p>
        )}
        {canChangeBooking && <a className="payment-history-link" href={bookingPath}>Back to booking</a>}
      </div>
      <ResidentNav active="book" />
    </main>
  )
}

export default Payment
