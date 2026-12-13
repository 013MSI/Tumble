import LogoutButton from './LogoutButton'
import AssistantWidget from './Assistant'
import { CartIcon } from './CartFlight'
import NotificationsBell from './NotificationsBell'
import ManagerIcon from './ManagerIcon'
import { useCart } from './cart'
import { initials } from './managerData'
import { useWallet } from './PointsContext'
import { useUser } from './UserContext'
import './ResidentLayout.css'

export function ResidentHeader() {
  const { items, countdown, expired, pending, cartLink } = useCart()
  return (
    <header className="signup-header resident-header">
      <div className="brand">
        <img src="/tumble-logo.png" width="34" height="34" alt="" />
        Tumble
      </div>
      <div className="resident-actions">
        <a className="cart-link" href="/cart" ref={cartLink}>
          <CartIcon />
          <span>Cart ({items.length})</span>
          {items.length > 0 && !pending && (
            <span className="cart-clock" role="timer" data-expired={expired || undefined}
              aria-label={expired ? 'Cart hold expired' : 'Time left to pay'}>
              {expired ? 'Expired' : countdown}
            </span>
          )}
        </a>
        <NotificationsBell />
        <LogoutButton className="resident-account-link" />
      </div>
    </header>
  )
}

export function ResidentHeading({ children }) {
  return (
    <div className="resident-heading">
      <section className="signup-intro">{children}</section>
      <AssistantWidget />
    </div>
  )
}

const navItems = [
  { key: 'machines', label: 'Machines', href: '/machines', icon: 'machines' },
  { key: 'book', label: 'Book', href: '/book', icon: 'calendar' },
  { key: 'history', label: 'History', href: '/history', icon: 'history' },
  { key: 'account', label: 'Account', href: '/settings', icon: 'user' },
]

// The sidebar and the narrow Account layout share one points button.
export function ResidentProfile({ inAccount = false }) {
  const { user } = useUser()
  const { wallet, error, desktop, open, showPoints, triggerRef } = useWallet()
  const showInAccount = !desktop
  if (inAccount !== showInAccount) return null

  const balance = wallet ? wallet.balance.toLocaleString() + (wallet.balance === 1 ? ' pt' : ' pts') : null

  return (
    <div className="resident-profile">
      <span className="resident-avatar" aria-hidden="true">{initials(user.name)}</span>
      <div>
        {inAccount ? <strong>{user.name}</strong> : (
          <a href="/settings">{user.name}<span className="visually-hidden">, view account</span></a>
        )}
        <button type="button" className="points-trigger" ref={triggerRef}
          aria-haspopup="dialog" aria-expanded={open} onClick={showPoints}>
          <ManagerIcon name="gift" size={15} />
          <span className="points-label">{balance ?? (error ? 'Points' : '… pts')}</span>
          <span className="visually-hidden">, view Tumble Points</span>
          <ManagerIcon name="chevron-right" size={14} />
        </button>
      </div>
    </div>
  )
}

// Resident navigation: a bottom tab bar on phones and tablets, a sidebar on
// desktop like the manager pages. `active` is the key of the current page.
// The logo and the account block only show in the sidebar.
export function ResidentNav({ active, hrefs = {} }) {
  const { user } = useUser()
  return (
    <nav className="machines-nav" aria-label="Resident navigation">
      <a className="brand resident-nav-brand" href="/machines">
        <img src="/favicon.svg" width="34" height="34" alt="" /> Tumble
      </a>
      {navItems.map((item) => {
        const content = <><ManagerIcon name={item.icon} /> {item.label}</>
        if (item.key === active) {
          return (
            <span className="machines-nav-item" aria-current="page" key={item.key}>
              {content}
            </span>
          )
        }

        return (
          <a className="machines-nav-item" href={hrefs[item.key] || item.href} key={item.key}>
            {content}
          </a>
        )
      })}
      {user && (
        <div className="resident-identity">
          <ResidentProfile />
          <LogoutButton className="resident-account-link" />
        </div>
      )}
    </nav>
  )
}
