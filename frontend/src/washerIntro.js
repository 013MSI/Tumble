// The real launcher SVG moves relative to its usual position. Its origin is
// between the washer's feet, at (32, 58) in the mascot's 64px viewBox.
const feet = 58 / 64
// Times are milliseconds. On the last three hops, each landing keeps the
// previous dent in the s and pushes it a little further down.
const jumps = [
  { letter: 0, launch: 140, land: 720, lift: .43 },
  { letter: 1, launch: 1000, land: 1550, lift: .59 },
  { letter: 2, launch: 1820, land: 2410, lift: .68 },
  { letter: 3, launch: 2710, land: 3390, lift: .81, level: .73 },
  { letter: 3, launch: 3665, land: 4150, lift: .61, level: .42 },
  { letter: 3, launch: 4435, land: 4990, lift: .88, level: .10 },
]
const flight = 6120
const arrival = flight + 1020
const duration = arrival + 300

function letterScale(level) {
  return { transform: `scale(${1 + (1 - level) * .27}, ${level})` }
}

function animateIntro(title, button, animations) {
  const mascot = button.querySelector('.assistant-mascot')
  const letters = [...title.querySelectorAll('.hop-letter')]
  const dock = mascot.getBoundingClientRect()
  const em = parseFloat(getComputedStyle(title).fontSize)
  const bounds = title.closest('.machines-heading').getBoundingClientRect()
  if (!dock.width || letters.length !== 4 || bounds.top < 0 || bounds.bottom > innerHeight) return

  const home = { x: dock.left + dock.width / 2, y: dock.top + dock.height * feet, size: 1 }
  const spots = letters.map((letter, i) => {
    const box = letter.getBoundingClientRect()
    const baseline = box.top + box.height * .87
    // The upright stems on L and d sit on opposite sides of the glyph.
    const x = box.left + box.width * [.28, .76, .5, .58][i]
    const height = em * (i < 2 ? .73 : .55)
    return { x, baseline, height, y: baseline - height }
  })
  const scale = Math.min(1.35, em * 1.08 / dock.width)
  const frameList = []
  function frame(time, spot, angle = 0, stretch = 1, opacity = 1) {
    const { x, y, size } = spot
    const transform = `translate(${x - home.x}px, ${y - home.y}px) rotate(${angle}deg) scale(${size / Math.sqrt(stretch)}, ${size * stretch})`
    frameList.push({ offset: time / duration, transform, opacity })
  }
  function animate(element, frames, timing) {
    const animation = element.animate(frames, timing)
    animations.push(animation)
    return animation
  }

  let from = { x: bounds.left + em * .23, y: spots[0].y + em * .32, size: scale * .45 }
  let level = 1
  jumps.forEach(({ letter: index, launch, land, lift, level: end = 1 }, i) => {
    const target = spots[index]
    const onS = index === 3
    const letterPose = height => ({
      x: target.x + (onS ? (1 - height) * em * .12 : 0),
      y: target.baseline - height * target.height,
      size: scale,
    })
    const to = letterPose(level)
    const headroom = (from.y + to.y) / 2 - bounds.top - dock.height * scale * .78
    const rise = Math.max(0, Math.min(em * lift, headroom))

    // Sample a parabola between the actual glyphs, including across a line break.
    for (let step = 0; step <= 18; step++) {
      const u = step / 18
      const arc = 4 * u * (1 - u)
      const x = from.x + (to.x - from.x) * u
      const y = from.y + (to.y - from.y) * u - rise * arc
      const angle = (i === 4 ? -9 : 11) * Math.sin(2 * Math.PI * u)
      frame(launch + u * (land - launch), { x, y, size: from.size + (scale - from.size) * u },
        angle, 1.07 - .1 * arc, i === 0 ? Math.min(1, u * 4) : 1)
    }

    const compressed = onS ? end - .045 : .83
    const rebound = onS ? end + .025 : 1.045
    const keyframes = [level, compressed, rebound, end].map(letterScale)
    animate(letters[index], keyframes, { delay: land, duration: 225, fill: 'forwards' })
    level = end
    from = letterPose(end)
    frame(land + 75, letterPose(compressed), -4, .79)
    frame(land + 150, letterPose(rebound), 3, 1.04)
    frame(land + 225, from)
  })

  // A beat on the flattened s, then one long leap to the chat button.
  frame(flight - 590, from, -7, 1.025)
  frame(flight - 190, from)
  frame(flight - 70, from, 5, .81)
  for (let step = 0; step <= 30; step++) {
    const t = step / 30
    const u = t * (2 - t)
    const x = from.x + (home.x - from.x) * u
    const y = from.y + (home.y - from.y) * t * t - 4 * em * 1.32 * t * (1 - t)
    const size = from.size + (1 - from.size) * t
    frame(flight + (arrival - flight) * t, { x, y, size }, 19 * Math.sin(Math.PI * t), 1.06)
  }
  frame(arrival + 75, home, -5, .79)
  frame(arrival + 190, home, 3, 1.055)
  frame(duration, home)
  animate(letters[3], [level, 1.15, .94, 1].map(letterScale),
    { delay: flight, duration: 490, fill: 'forwards', easing: 'ease-out' })
  animate(button, [
    { backgroundColor: 'transparent', borderColor: 'transparent', boxShadow: 'none' },
    { backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)', boxShadow: '0 10px 24px rgba(25, 59, 60, .16)' },
  ], { delay: arrival - 130, duration: 250, fill: 'forwards' })
  return animate(mascot, frameList, { duration, fill: 'both' })
}

// Login loads a new document, just like an ordinary Machines link. Carry the
// successful sign-in across that one navigation in this tab only.
const loginKey = 'tumble-washer-login'

export function rememberWasherLogin(userId) {
  try {
    sessionStorage.setItem(loginKey, String(userId))
  } catch {
    // The optional greeting should never block sign-in.
  }
}

export function washerIntroReason(userId) {
  if (document.wasDiscarded) return null
  const type = performance.getEntriesByType('navigation')[0]?.type
  if (type === 'reload') return 'refresh'
  if (type !== 'navigate') return null
  try {
    return sessionStorage.getItem(loginKey) === String(userId) ? 'login' : null
  } catch {
    return null
  }
}

export function startWasherIntro(title, button) {
  // Consume the sign-in even if reduced motion skips the animation. React
  // keeps the initial reason for the lifetime of this page.
  try {
    sessionStorage.removeItem(loginKey)
  } catch {
    // Refresh playback does not need storage.
  }

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  if (motion.matches || document.hidden || !button.animate) return

  const events = new AbortController()
  const { signal } = events
  const animations = []
  button.dataset.intro = 'waiting'
  let timeout = setTimeout(finish, 1500)
  function finish() {
    events.abort()
    clearTimeout(timeout)
    clearTimeout(start)
    for (const animation of animations) animation.cancel()
    delete button.dataset.intro
  }

  // Allow the banner entrance and font loading to settle before measuring.
  const start = setTimeout(async () => {
    try {
      await document.fonts.ready
      if (signal.aborted) return
      clearTimeout(timeout)
      timeout = setTimeout(finish, duration + 500)
      button.dataset.intro = 'playing'
      const animation = animateIntro(title, button, animations)
      if (animation) await animation.finished
    } catch {
      // Interruption or unavailable browser features must never hide the helper.
    } finally {
      if (!signal.aborted) finish()
    }
  }, 260)
  for (const event of ['scroll', 'resize', 'keydown', 'pagehide']) {
    window.addEventListener(event, finish, { signal })
  }
  document.addEventListener('visibilitychange', finish, { signal })
  // Keep a click on the moving washer attached to the launcher until release.
  button.addEventListener('pointerdown', event => button.setPointerCapture(event.pointerId), { signal })
  button.addEventListener('click', finish, { signal })
  button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) finish()
  }, { signal })
  motion.addEventListener('change', finish, { signal })
  return finish
}
