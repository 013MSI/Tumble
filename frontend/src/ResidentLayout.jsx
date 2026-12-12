import LogoutButton from './LogoutButton'
import { useCart } from './cart'

export function ResidentHeader() {
  const { items, countdown, expired, pending } = useCart()
  return (
    <header className="signup-header resident-header">
      <div className="brand">
        <img src="/favicon.svg" width="34" height="34" alt="" />
        Tumble
      </div>
      <div className="resident-actions">
        <a className="cart-link" href="/cart">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 3h3l2.5 12h11L21 6H6" />
            <circle cx="9" cy="19.5" r="1.3" />
            <circle cx="18" cy="19.5" r="1.3" />
          </svg>
          <span>Cart ({items.length})</span>
          {items.length > 0 && !pending && (
            <span className="cart-clock" role="timer" aria-label="Time left to pay">
              {expired ? 'Expired' : countdown}
            </span>
          )}
        </a>
        <LogoutButton className="resident-account-link" />
      </div>
    </header>
  )
}

const navItems = [
  { key: 'machines', label: 'Machines', href: '/machines' },
  { key: 'book', label: 'Book', href: '/book' },
  { key: 'assistant', label: 'Assistant', href: '/assistant' },
  { key: 'history', label: 'History', href: '/history' },
  { key: 'account', label: 'Account', href: '/settings' },
]

// Bottom navigation for resident pages. `active` is the key of the current page.
export function ResidentNav({ active, hrefs = {} }) {
  return (
    <nav className="machines-nav" aria-label="Resident navigation">
      {navItems.map((item) => {
        if (item.key === active) {
          return (
            <span className="machines-nav-item" aria-current="page" key={item.key}>
              {item.label}
            </span>
          )
        }

        return (
          <a className="machines-nav-item" href={hrefs[item.key] || item.href} key={item.key}>
            {item.label}
          </a>
        )
      })}
    </nav>
  )
}
