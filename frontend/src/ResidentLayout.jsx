import LogoutButton from './LogoutButton'

export function ResidentHeader() {
  return (
    <header className="signup-header">
      <div className="brand">
        <img src="/tumble-logo.png" width="34" height="34" alt="" />
        Tumble
      </div>
      <LogoutButton className="resident-account-link" />
    </header>
  )
}

const navItems = [
  { key: 'machines', label: 'Machines', href: '/machines' },
  { key: 'book', label: 'Book', href: '/book' },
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
