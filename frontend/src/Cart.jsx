import { useState } from 'react'
import { byDay, cartDate, cartLimit, cycleTime, editUrl, machineLabel, money, slotKey, useCart } from './cart'
import { ResidentHeader, ResidentHeading, ResidentNav } from './ResidentLayout'
import MachineIcon from './MachineIcon'
import LaundryBasket from './LaundryBasket'

// The same machine can be listed more than once, so buttons name the time too.
function lineLabel(item) {
  return machineLabel(item) + ' at ' + cycleTime.format(new Date(item.start_at))
}

function Cart() {
  const cart = useCart()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { items, expired, pending } = cart
  const blocked = busy || cart.loading || Boolean(cart.error)
  const room = items.length < cartLimit && cart.remaining !== 0

  async function change(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="signup-page payment-page cart-page">
      <ResidentHeader />
      <ResidentHeading>
        <LaundryBasket />
        <h1>Your cart</h1>
        {cart.notice && <p className="manager-form-message" role="status">{cart.notice}</p>}
        {cart.error && (
          <div className="cart-error" role="alert">
            {cart.error} <button onClick={cart.refresh} disabled={busy || cart.loading}>Try again</button>
          </div>
        )}
        {cart.loading && <p role="status">Checking your cart…</p>}
        {items.length > 0 && !cart.loading && (
          <p role="status">
            {pending ? 'Review your last payment attempt before changing the cart.'
              : expired ? 'Your hold expired. Check availability to hold these times again.'
                : 'Pay before the timer runs out to keep these times.'}
          </p>
        )}
      </ResidentHeading>

      {!items.length && !cart.loading && !cart.error && (
        <section className="book-picker-empty">
          <p>Your cart is empty. Choose a machine and time to get started.</p>
          <a className="create-button" href="/machines">Browse machines</a>
        </section>
      )}

      {items.length > 0 && (
        <>
          <section className="payment-summary" aria-label="Cart items">
            {byDay(items).map(([date, lines]) => (
              <div className="cart-day-group" key={date}>
                <h2 className="cart-day">{cartDate.format(new Date(lines[0].start_at))}</h2>
                {lines.map((item) => (
                  <article className="cart-item" key={slotKey(item)}>
                    <MachineIcon type={item.machine_type} />
                    <div className="cart-item-details">
                      <h3>{machineLabel(item)}</h3>
                      <span>{cycleTime.formatRange(new Date(item.start_at), new Date(item.end_at))}</span>
                    </div>
                    <strong>{money.format(item.amount)}</strong>
                    {!pending && (
                      <div className="cart-item-actions">
                        <button disabled={blocked} aria-label={'Edit ' + lineLabel(item)}
                          onClick={() => window.location.assign(editUrl(item))}>
                          Edit
                        </button>
                        <button disabled={blocked} aria-label={'Remove ' + lineLabel(item)}
                          onClick={() => change(() => cart.remove(item))}>
                          Remove
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ))}
          </section>
          <div className="checkout-aside">
            <section className="payment-total">
              <div className="payment-total-row">
                <span>{items.length} {items.length === 1 ? 'machine' : 'machines'}</span>
                <strong>{money.format(cart.total)}</strong>
              </div>
              {!expired && !pending && (
                <p>{room ? 'You can add ' + Math.min(cartLimit - items.length, cart.remaining ?? cartLimit) + ' more.'
                  : 'You’ve reached your booking limit.'}</p>
              )}
              {items.length > 1 && <p>You can cancel all {items.length} machines together before the first cycle starts.</p>}
            </section>
            {error && <p className="payment-notice" role="alert">{error}</p>}
            {expired && !pending ? (
              <button className="booking-continue" disabled={blocked}
                onClick={() => change(() => cart.replace(items, true))}>
                {busy ? 'Checking…' : 'Check availability again'}
              </button>
            ) : (
              <button className="booking-continue" disabled={!pending && blocked}
                onClick={() => window.location.assign(cart.paymentUrl)}>
                {pending ? 'Review payment' : 'Checkout · ' + money.format(cart.total)}
              </button>
            )}
            {!pending && !expired && room && (
              <a className="cart-browse" href="/machines">Continue browsing</a>
            )}
          </div>
        </>
      )}
      <ResidentNav />
    </main>
  )
}

export default Cart
