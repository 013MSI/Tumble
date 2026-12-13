import { useCallback, useEffect, useRef, useState } from 'react'
import { getCart, removeFromCart, updateCart } from './api'
import { CartContext, cartCountdown, cartTotal, reconcileHolds, sameSlot } from './cart'
import CartExpiredDialog from './CartExpiredDialog'
import CartFlight from './CartFlight'
import { showExpiredNotice } from './cartExpiry'
import { cartCheckoutKey, cartStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { notifyBookingUpdate, subscribeToBookingUpdates } from './bookingUpdates'
import { useUser } from './UserContext'

const empty = { items: [], expires_at: null }

function withServerClock(cart) {
  return { ...cart, offset: Date.parse(cart.server_time) - Date.now() }
}

function CartProvider({ children }) {
  const { user } = useUser()
  const key = cartStorageKey(user.id)
  const [cart, setCart] = useState(() => readCheckout(key) ?? empty)
  const [pending] = useState(() => {
    const saved = readCheckout(cartCheckoutKey(user.id, cart.cart_id))
    return Boolean(saved?.request && !saved.receipt)
  })
  const [loading, setLoading] = useState(Boolean(cart.cart_id) && !pending)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const revision = useRef(0)
  const [now, setNow] = useState(Date.now)
  const [version, setVersion] = useState(0)
  const [flight, setFlight] = useState(null)
  const cartLink = useRef(null)

  const store = useCallback((next, message = '') => {
    revision.current += 1
    const updated = next.items.length ? next : empty
    saveCheckout(key, updated === empty ? null : updated)
    setCart(updated)
    setNow(Date.now())
    setError('')
    setNotice(previous => message ?? previous)
  }, [key])

  // Each resident page is a new document. Recover holds from MySQL on entry,
  // including when the previous page lost the response to a cart update.
  useEffect(() => {
    let active = true
    async function sync() {
      const saved = readCheckout(key)
      if (!saved?.cart_id || pending) return
      // Don't replace the snapshot of a payment attempt with consumed holds.
      const checkoutKey = cartCheckoutKey(user.id, saved.cart_id)
      const attempt = readCheckout(checkoutKey)
      if (attempt?.receipt) {
        store(empty)
        setLoading(false)
        return
      }
      if (attempt?.request) return
      const request = ++revision.current
      try {
        const current = await getCart(saved.cart_id)
        if (!active || request !== revision.current || readCheckout(checkoutKey)?.request) return
        const result = reconcileHolds(saved, withServerClock(current))
        if (!result.notice && result.cart.expires_at === saved.expires_at &&
            result.cart.remaining_capacity === saved.remaining_capacity) {
          // Preserve item identities so a routine poll doesn't reload the slot picker.
          setError('')
        } else {
          store(result.cart, result.notice ?? null)
        }
      } catch (failure) {
        if (active && request === revision.current) setError(failure.message)
      } finally {
        if (active) setLoading(false)
      }
    }
    void sync()
    const unsubscribe = cart.expires_at && !pending ? subscribeToBookingUpdates(sync) : null
    function onRestore(event) {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', onRestore)
    return () => {
      active = false
      unsubscribe?.()
      window.removeEventListener('pageshow', onRestore)
    }
  }, [key, user.id, cart.expires_at, pending, store, version])

  useEffect(() => {
    if (!cart.expires_at) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [cart.expires_at])

  const { items, cart_id: id, expires_at: deadline } = cart
  const countdown = deadline && cartCountdown(deadline, now + (cart.offset ?? 0))
  const expired = items.length > 0 && (!deadline || countdown === '00:00')

  function refresh() {
    setLoading(true)
    setVersion((value) => value + 1)
  }

  async function replace(itemsToHold, renew = false) {
    revision.current += 1
    const cartId = id ?? crypto.randomUUID()
    if (expired && !renew) {
      store({ ...cart, items: itemsToHold, expires_at: null })
      return
    }
    // Store the ID first so a lost response can be recovered on refresh.
    if (!saveCheckout(key, { ...cart, cart_id: cartId })) {
      throw new Error('Enable browser storage to use your cart.')
    }
    try {
      const result = await updateCart(user.id, cartId, itemsToHold, renew ? null : deadline, renew ? [] : items)
      store(withServerClock(result))
      notifyBookingUpdate()
    } catch (failure) {
      refresh()
      throw failure
    }
  }

  async function remove(line) {
    revision.current += 1
    if (expired) {
      store({ ...cart, items: items.filter((item) => !sameSlot(item, line)) })
      return
    }
    try {
      const result = await removeFromCart(user.id, id, line, cart)
      store(withServerClock(result))
      notifyBookingUpdate()
    } catch (failure) {
      refresh()
      throw failure
    }
  }

  // Only successful additions use this transition. Editing, renewing a hold
  // and restoring a saved cart should never look like an extra reservation.
  function openAfterAdd(button, additions) {
    const from = button.getBoundingClientRect()
    if (!from.width || document.hidden || !button.animate ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.location.assign('/cart')
      return
    }
    setFlight({ from, type: additions[0].machine_type, count: additions.length })
  }

  function paid(cartId) {
    if (cartId === id) store(empty)
  }

  // An unrelated five-minute hold must not interrupt the offer's own checkout.
  const reviewingOffer = window.location.pathname === '/pay' && new URLSearchParams(window.location.search).has('offer')
  const expiredNotice = !reviewingOffer && showExpiredNotice({
    expired,
    pending,
    paymentStarted: Boolean(id && readCheckout(cartCheckoutKey(user.id, id))?.request),
  })

  return (
    <CartContext.Provider value={{
      id, items, countdown, expired, pending, error, notice, loading, refresh, replace, remove, paid,
      cartLink, openAfterAdd, arriving: Boolean(flight),
      total: cartTotal(items), remaining: cart.remaining_capacity,
      paymentUrl: '/pay?cart=' + id,
    }}>
      {children}
      {flight && <CartFlight flight={flight} cartLink={cartLink} total={items.length} />}
      {expiredNotice && (
        // The holds already lapsed on the server, so clearing is local only.
        <CartExpiredDialog items={items}
          onRenew={() => replace(items, true)}
          onClear={() => store(empty, '')} />
      )}
    </CartContext.Provider>
  )
}

export default CartProvider
