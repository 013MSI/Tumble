import { useCallback, useEffect, useRef, useState } from 'react'
import { getMachineCatalog, getSlotAvailability, submitCheckout } from './api'
import BookingReceipt, { BookingSummary } from './BookingReceipt'
import { bookingStartAt } from './bookingTimes'
import { cartCheckoutKey, checkoutPoints, checkoutStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { useWallet } from './PointsContext'
import { useCart } from './cart'
import { getWaitlist } from './residentExtras'
import { offerTimeLeft } from './waitlistState'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { formatDuration } from './bookingPhase'
import PaymentCard from './PaymentCard'
import { ResidentHeader, ResidentNav } from './ResidentLayout'
import SavedCards from './SavedCards'
import { cardLabel, checkoutCard, isDeclineCard, prefilledTestCard, validateTestCard } from './testCard'
import { useSavedCards } from './useSavedCards'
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

// Offers have independent, nonrenewable carts. Never replace the resident's
// regular cart or reset the offer deadline on refresh or payment retry.
async function loadOffer(offerId) {
  const data = await getWaitlist()
  const entry = data.entries.find((row) => String(row.offer?.offer_id) === offerId)
  if (!entry?.offer) throw new Error('This waitlist offer has ended. Check your waitlist for other openings.')
  const { cart_id, machine_id, start_at, end_at, amount, expires_at } = entry.offer
  return {
    cart_id, expires_at, serverTime: data.server_time, receivedAt: Date.now(),
    bookings: [{ machine_id, machine_type: entry.machine_type, start_at, end_at, amount }],
    total: amount,
  }
}

function Payment() {
  const { user } = useUser()
  const cart = useCart()
  const [checkoutResidentId] = useState(user.id)
  const search = window.location.search
  const params = new URLSearchParams(search)
  const offerId = params.get('offer')
  const cartId = offerId ? null : params.get('cart')
  const machineId = Number(params.get('machine'))
  const dryerParam = params.get('dryer')
  const dryerId = !dryerParam || dryerParam === 'false' ? null : Number(dryerParam)
  const date = params.get('date')
  const time = params.get('time')
  const startAt = bookingStartAt(date, time)
  const legacySelection = Number.isSafeInteger(machineId) && machineId > 0 && startAt !== null &&
    (dryerId === null || (Number.isSafeInteger(dryerId) && dryerId > 0))
  const validSelection = offerId ? /^[1-9]\d*$/.test(offerId)
    : cartId ? cartId === cart.id && cart.items.length > 0 : legacySelection
  const storageKey = offerId ? cartCheckoutKey(checkoutResidentId, 'offer-' + offerId)
    : cartId ? cartCheckoutKey(checkoutResidentId, cartId)
    : checkoutStorageKey(checkoutResidentId, machineId, dryerId, date, time)
  const bookingPath = offerId ? '/book#waitlist' : cartId ? '/cart' : '/book' + search
  const [checkout, setCheckout] = useState(() => (cartId || validSelection) ? readCheckout(storageKey) : null)
  const [quote, setQuote] = useState(null)
  const [quoteError, setQuoteError] = useState(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [card, setCard] = useState(prefilledTestCard)
  const [selectedCardId, setSelectedCardId] = useState(null)
  const [cardErrors, setCardErrors] = useState({})
  const [paymentError, setPaymentError] = useState(null)
  const { wallet, error: pointsError } = useWallet()
  const [chosenPoints, setChosenPoints] = useState(0)
  const [paying, setPaying] = useState(false)
  const inFlight = useRef(false)
  const hasAttempt = Boolean(checkout?.request)
  const saved = useSavedCards(validSelection && !hasAttempt)
  const selected = checkoutCard(saved.cards, selectedCardId, window.location.protocol)
  const cartReady = validSelection && !cart.loading && !cart.error && !cart.expired && !cart.notice
  const cartReview = cartReady ? { bookings: cart.items, total: cart.total } : null
  const review = checkout?.review ?? (cartId ? cartReview : quote)
  const [now, setNow] = useState(Date.now)
  const countdown = offerId && review && !hasAttempt
    ? offerTimeLeft(review, review.serverTime, review.receivedAt, Math.max(now, review.receivedAt)) : null
  const offerEnded = countdown === 0
  const ticking = countdown > 0
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [ticking])

  const grossCents = Math.round(Number(review?.total ?? 0) * 100)
  const { availablePoints, selectedPoints, needsReview, cashCents } =
    checkoutPoints(grossCents, wallet?.balance, chosenPoints, checkout?.request)
  const payWithPointsOnly = cashCents === 0 && grossCents > 0

  const returnToBooking = useCallback(() => {
    saveCheckout(storageKey, null)
    window.location.replace(bookingPath)
  }, [storageKey, bookingPath])

  useEffect(() => {
    if (cartId || !validSelection || hasAttempt || checkout?.receipt) return

    let active = true
    let latest = 0
    async function refresh() {
      const id = ++latest
      try {
        const next = await (offerId ? loadOffer(offerId) : loadReview(machineId, dryerId, startAt))
        if (active && id === latest) {
          setQuote(next)
          setQuoteError(null)
        }
      } catch (error) {
        if (active && id === latest) {
          setQuote(null)
          setQuoteError(error)
        }
      }
    }
    void refresh()
    const unsubscribe = offerId ? subscribeToBookingUpdates(refresh) : null
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [offerId, cartId, validSelection, hasAttempt, checkout?.receipt, machineId, dryerId, startAt, requestVersion])

  const rejected = rejectedStatuses.includes(paymentError?.status)
  const expired = paymentError?.status === 401
  const accountChanged = paymentError?.code === 'checkout_account_changed'

  function selectCard(id) {
    setSelectedCardId(id)
    setCardErrors({})
  }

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
    if (inFlight.current || !review || rejected || expired || offerEnded || needsReview) return

    if (!hasAttempt && !payWithPointsOnly) {
      if (!selected) return
      if (isDeclineCard(selected)) {
        setCardErrors({ saved: 'This test card was declined. Edit it or choose another card.' })
        Array.from(event.currentTarget.elements).find(field => field.checked)?.focus()
        return
      }
      const errors = selected.manual ? validateTestCard(card) : {}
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
          ...(cartId || offerId
            ? { cart_id: cartId || review.cart_id, items: review.bookings }
            : { machine_id: machineId, dryer_id: dryerId, start_at: startAt }),
          expected_total: review.total,
          points_to_redeem: selectedPoints,
        },
        review,
        // Keep the masked label on this receipt even if the card is edited later.
        paidWith: !payWithPointsOnly && selected?.card_id ? cardLabel(selected) : null,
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
    return <BookingReceipt receipt={checkout.receipt} paidWith={checkout.paidWith} onUnavailable={returnToBooking} />
  }

  if (!review || accountChanged || offerEnded) {
    return (
      <main className="signup-page payment-page">
        <ResidentHeader />
        <section className="signup-intro">
          <h1>Review &amp; pay</h1>
          {offerEnded ? (
            <p role="alert">This waitlist offer has expired. Check your waitlist for other openings.</p>
          ) : accountChanged ? (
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
          {offerId ? 'Back to waitlist' : accountChanged ? 'Review booking again' : cartId ? 'Back to cart' : 'Back to booking'}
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
      {!payWithPointsOnly && !hasAttempt && (
        <SavedCards saved={saved} selected={selected} onSelect={selectCard}
          disabled={paying || rejected || expired} error={cardErrors.saved} />
      )}
      {!payWithPointsOnly && !hasAttempt && selected?.manual ? (
        <PaymentCard
          card={card}
          errors={cardErrors}
          onChange={updateCard}
          onSubmit={pay}
          disabled={paying || rejected || expired}
        />
      ) : (
        <form id="checkout-card-form" onSubmit={pay} />
      )}

      <div className="checkout-aside">
        <section className="payment-total">
          {ticking && <div className="payment-total-row">
            <span>Waitlist offer ends in</span>
            <strong role="timer">{formatDuration(countdown)}</strong>
          </div>}
          <div className="payment-total-row">
            <span>Subtotal</span>
            <strong>{formattedTotal}</strong>
          </div>
          {(availablePoints > 0 || selectedPoints > 0) && (
            <label className="checkout-points-option">
              <input type="checkbox" checked={selectedPoints > 0}
                disabled={hasAttempt || paying || rejected || expired}
                onChange={(event) => setChosenPoints(event.target.checked ? Math.min(availablePoints, grossCents) : 0)} />
              <span>Use Tumble Points <small>{availablePoints.toLocaleString()} available</small></span>
            </label>
          )}
          {pointsError && <p className="checkout-points-error">Couldn’t refresh points. {pointsError.message}</p>}
          {needsReview && (
            <p className="checkout-points-error" role="alert">
              Your balance changed. Uncheck Use Tumble Points to review your total.
            </p>
          )}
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
          form="checkout-card-form"
          aria-busy={paying}
          disabled={paying || rejected || expired || needsReview || (!hasAttempt && !payWithPointsOnly && !selected)}
        >
          {buttonLabel}
        </button>
        {invalidFields > 0 && selected?.manual && !payWithPointsOnly && (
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
          {offerId ? 'Back to waitlist' : cartId ? 'Back to cart' : 'Back to booking'}
        </a>}
      </div>
      <ResidentNav active="book" />
    </main>
  )
}

export default Payment
