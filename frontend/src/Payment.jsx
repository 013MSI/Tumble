import { useCallback, useEffect, useRef, useState } from 'react'
import { getMachineCatalog, getSlotAvailability, submitCheckout } from './api'
import BookingReceipt, { BookingSummary } from './BookingReceipt'
import { bookingStartAt } from './bookingTimes'
import { cartCheckoutKey, checkoutStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { useCart } from './cart'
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
  const cart = useCart()
  const [checkoutResidentId] = useState(user.id)
  const search = window.location.search
  const params = new URLSearchParams(search)
  const cartId = params.get('cart')
  const machineId = Number(params.get('machine'))
  const dryerParam = params.get('dryer')
  const dryerId = !dryerParam || dryerParam === 'false' ? null : Number(dryerParam)
  const date = params.get('date')
  const time = params.get('time')
  const startAt = bookingStartAt(date, time)
  const legacySelection = Number.isSafeInteger(machineId) && machineId > 0 && startAt !== null &&
    (dryerId === null || (Number.isSafeInteger(dryerId) && dryerId > 0))
  const validSelection = cartId ? cartId === cart.id && cart.items.length > 0 : legacySelection
  const storageKey = cartId ? cartCheckoutKey(checkoutResidentId, cartId)
    : checkoutStorageKey(checkoutResidentId, machineId, dryerId, date, time)
  const bookingPath = cartId ? '/cart' : '/book' + search
  const [checkout, setCheckout] = useState(() => (cartId || validSelection) ? readCheckout(storageKey) : null)
  const [quote, setQuote] = useState(null)
  const [quoteError, setQuoteError] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [card, setCard] = useState(prefilledTestCard)
  const [cardErrors, setCardErrors] = useState({})
  const [paymentError, setPaymentError] = useState(null)
  const [paying, setPaying] = useState(false)
  const inFlight = useRef(false)
  const hasAttempt = Boolean(checkout?.request)
  const cartReady = validSelection && !cart.loading && !cart.error && !cart.expired && !cart.notice
  const cartReview = cartReady ? { bookings: cart.items, total: cart.total } : null
  const review = checkout?.review ?? (cartId ? cartReview : quote)

  const returnToBooking = useCallback(() => {
    saveCheckout(storageKey, null)
    window.location.replace(bookingPath)
  }, [storageKey, bookingPath])

  useEffect(() => {
    if (cartId || !validSelection || hasAttempt || checkout?.receipt) return

    let active = true
    loadReview(machineId, dryerId, startAt)
      .then((next) => { if (active) setQuote(next) })
      .catch((error) => { if (active) setQuoteError(error) })
    return () => { active = false }
  }, [cartId, validSelection, hasAttempt, checkout?.receipt, machineId, dryerId, startAt, requestVersion])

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

    if (!hasAttempt) {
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
          ...(cartId
            ? { cart_id: cartId, items: review.bookings }
            : { machine_id: machineId, dryer_id: dryerId, start_at: startAt }),
          expected_total: review.total,
        },
        review,
      }
      setCheckout(attempt)
      saveCheckout(storageKey, attempt)
      const receipt = await submitCheckout(attempt.request, checkoutResidentId)
      if (!receipt.bookings?.length) throw new Error('The booking confirmation could not be read.')
      const confirmed = { ...attempt, receipt }
      saveCheckout(storageKey, confirmed)
      if (cartId) cart.paid(cartId)
      setCheckout(confirmed)
    } catch (error) {
      const keepPendingAttempt = hasAttempt && error.code === 'checkout_account_changed'
      if (!keepPendingAttempt && rejectedStatuses.includes(error.status)) saveCheckout(storageKey, null)
      if (error.code === 'checkout_partially_cancelled' || error.code === 'checkout_cancelled') {
        // A lost payment response can be retried after a machine goes offline.
        // The checkout already succeeded, so never offer a second payment.
        if (cartId) cart.paid(cartId)
        const checkoutId = checkout?.request?.checkout_id
        window.location.replace(checkoutId ? '/history?checkout=' + encodeURIComponent(checkoutId) : '/history')
      }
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
          ) : cartId && !cart.loading ? (
            <p className="form-message" role="alert">
              {cart.error || cart.notice || (cart.expired ? 'Your hold expired. Check availability again in your cart.'
                : 'Your cart has changed. Review your selections before paying.')}
            </p>
          ) : !validSelection && !cartId ? (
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
          {accountChanged ? 'Review booking again' : cartId ? 'Back to cart' : 'Back to booking'}
        </a>
        <ResidentNav active="book" />
      </main>
    )
  }

  const formattedTotal = amountFormat.format(review.total)
  const canChangeBooking = !hasAttempt || rejected
  const invalidFields = Object.keys(cardErrors).length
  let buttonLabel = 'Pay ' + formattedTotal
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
      <PaymentCard
        card={card}
        errors={cardErrors}
        onChange={updateCard}
        onSubmit={pay}
        disabled={paying || rejected || expired}
      />

      <div className="checkout-aside">
        <section className="payment-total">
          <div className="payment-total-row">
            <span>Total amount</span>
            <strong>{formattedTotal}</strong>
          </div>
        </section>
        <button
          className="payment-submit"
          type="submit"
          form="checkout-card-form"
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
              ? 'A price changed. Review the updated prices before paying.'
              : paymentError.message}
            {expired && <> <a href="/login">Log in again</a></>}
          </p>
        )}
        {canChangeBooking && <a className="payment-history-link" href={bookingPath}>
          {cartId ? 'Back to cart' : 'Back to booking'}
        </a>}
      </div>
      <ResidentNav active="book" />
    </main>
  )
}

export default Payment
