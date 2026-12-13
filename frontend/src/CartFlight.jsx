import { useLayoutEffect, useRef } from 'react'
import MachineIcon from './MachineIcon'
import './CartFlight.css'

export function CartIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 3h3l2.5 12h11L21 6H6" />
      <circle cx="9" cy="19.5" r="1.3" />
      <circle cx="18" cy="19.5" r="1.3" />
    </svg>
  )
}

function center(box) {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

// Bend toward the roomier side of the screen, then tuck into the basket.
// The bubbles follow the same arc a few frames behind the machine.
function flightFrames(from, to) {
  const side = (from.x + to.x) / 2 > window.innerWidth / 2 ? -1 : 1
  const bend = side * Math.min(110, window.innerWidth * .17)
  const lift = Math.min(90, Math.abs(from.y - to.y) * .32)
  return Array.from({ length: 33 }, (_, index) => {
    const t = index / 32
    const arc = 4 * t * (1 - t)
    const x = from.x + (to.x - from.x) * t + bend * arc
    const y = from.y + (to.y - from.y) * t - lift * arc
    const scale = .6 + .72 * arc - .43 * t
    return {
      transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${side * arc * 20}deg) scale(${scale})`,
      opacity: Math.min(1, t * 12, (1 - t) * 12),
    }
  })
}

export default function CartFlight({ flight, cartLink, total }) {
  const scene = useRef(null)
  useLayoutEffect(() => {
    // Measure after React has displayed the actual count and the hold timer.
    const layer = scene.current
    const link = cartLink.current
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const animations = []
    let active = true
    function finish() {
      if (!active) return
      active = false
      window.location.assign('/cart')
    }

    // Navigation must also work if the browser pauses or cancels animation.
    const timeout = window.setTimeout(finish, 900)
    window.addEventListener('resize', finish)
    document.addEventListener('visibilitychange', finish)
    motion.addEventListener('change', finish)
    try {
      const box = link?.getBoundingClientRect()
      let target = link
      if (!box || box.top < 0 || box.bottom > window.innerHeight) {
        target = layer.querySelector('.cart-flight-dock')
        target.hidden = false
      }
      const basket = target.querySelector('svg').getBoundingClientRect()
      const to = center(basket.width ? basket : target.getBoundingClientRect())
      const frames = flightFrames(center(flight.from), to)
      const timing = { duration: 540, fill: 'both', easing: 'cubic-bezier(.24,.04,.56,1)' }
      const trail = layer.querySelectorAll('.cart-bubble')
      trail.forEach((bubble, i) => {
        animations.push(bubble.animate(frames, { ...timing, delay: 42 + i * 38 }))
      })
      animations.push(layer.querySelector('.cart-flight').animate(frames, timing))
      const landing = target.animate([
        { transform: 'scale(1)' },
        { transform: 'translateY(3px) scale(1.08, .94)', backgroundColor: 'var(--color-blue)' },
        { transform: 'translateY(-2px) scale(.98, 1.04)' },
        { transform: 'scale(1)' },
      ], { duration: 245, delay: 490, easing: 'ease-out' })
      animations.push(landing)
      landing.finished.then(finish, finish)
    } catch {
      finish()
    }
    return () => {
      active = false
      clearTimeout(timeout)
      window.removeEventListener('resize', finish)
      document.removeEventListener('visibilitychange', finish)
      motion.removeEventListener('change', finish)
      animations.forEach(animation => animation.cancel())
    }
  }, [flight, cartLink])

  return (
    <div className="cart-flight-scene" ref={scene} aria-hidden="true">
      <div className="cart-flight-dock" hidden><CartIcon /> Cart ({total})</div>
      <span className="cart-bubble" />
      <span className="cart-bubble" />
      <span className="cart-bubble" />
      <div className="cart-flight">
        <MachineIcon type={flight.type} />
        {flight.count > 1 && <strong>×{flight.count}</strong>}
      </div>
    </div>
  )
}
