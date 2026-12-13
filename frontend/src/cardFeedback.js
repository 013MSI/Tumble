export function rejectCardField(input) {
  if (!input?.animate) return
  // Replaying the same mistake should restart the shake, even if the error
  // message hasn't changed. Leave the field and its caret in place.
  input.getAnimations().find(animation => animation.id === 'card-rejection')?.cancel()
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const frames = reduced
    ? { borderColor: ['var(--color-danger)', 'var(--color-danger)'] }
    : { transform: [0, -5, 5, -4, 3, -1, 0].map(x => 'translateX(' + x + 'px)') }
  input.animate(frames, { id: 'card-rejection', duration: 300, easing: 'ease-out' })
}
