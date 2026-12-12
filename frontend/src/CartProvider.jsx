import { useCallback, useEffect, useState } from 'react'
import { getCart, removeFromCart, updateCart } from './api'
import { CartContext, cartCountdown, cartTotal } from './cart'
import { cartCheckoutKey, cartStorageKey, readCheckout, saveCheckout } from './checkoutSession'
import { notifyBookingUpdate } from './bookingUpdates'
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
  const [now, setNow] = useState(Date.now)
  const [version, setVersion] = useState(0)

  const store = useCallback((next) => {
    const updated = next.items.length ? next : empty
    saveCheckout(key, updated === empty ? null : updated)
    setCart(updated)
    setNow(Date.now())
    setError('')
  }, [key])

  // Each resident page is a new document. Recover holds from MySQL on entry,
  // including when the previous page lost the response to a cart update.
  useEffect(() => {
    const saved = readCheckout(key)
    let active = true
    // A pending payment replays its frozen request even if the holds were consumed.
    if (saved?.cart_id && !pending) {
      getCart(saved.cart_id).then((current) => {
        if (!active) return
        if (current.items.length) {
          store(withServerClock(current))
        } else {
          // Keep the choices editable after the server releases the holds.
          store({ ...saved, expires_at: null })
        }
      }).catch((failure) => {
        if (active) setError(failure.message)
      }).finally(() => {
        if (active) setLoading(false)
      })
    }
    function onRestore(event) {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pageshow', onRestore)
    return () => {
      active = false
      window.removeEventListener('pageshow', onRestore)
    }
  }, [key, pending, store, version])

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

  async function remove(machineId) {
    if (expired) {
      store({ ...cart, items: items.filter((item) => item.machine_id !== machineId) })
      return
    }
    try {
      const result = await removeFromCart(user.id, id, machineId, cart)
      store(withServerClock(result))
      notifyBookingUpdate()
    } catch (failure) {
      refresh()
      throw failure
    }
  }

  function paid(cartId) {
    if (cartId === id) store(empty)
  }

  return (
    <CartContext.Provider value={{
      id, items, countdown, expired, pending, error, loading, refresh, replace, remove, paid,
      total: cartTotal(items), remaining: cart.remaining_capacity,
      paymentUrl: '/pay?cart=' + id,
    }}>
      {children}
    </CartContext.Provider>
  )
}

export default CartProvider
