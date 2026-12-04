// A link between the sign-up and log-in pages that switches pages inside the
// app (no reload), so the hero stays put and the form eases in. Modified
// clicks (new tab, etc.) and missing onNavigate fall back to a normal link.
function AuthLink({ to, onNavigate, children }) {
  function handleClick(event) {
    if (
      !onNavigate ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }
    event.preventDefault()
    onNavigate(to)
  }

  return (
    <a href={to} onClick={handleClick}>
      {children}
    </a>
  )
}

export default AuthLink
