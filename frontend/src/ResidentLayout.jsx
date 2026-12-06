import LogoutButton from './LogoutButton'

export function ResidentHeader() {
  return (
    <header className="signup-header">
      <div className="brand">Tumble</div>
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
      {navItems.map((item, index) => {
        const number = String(index + 1).padStart(2, '0')

        if (item.key === active) {
          return (
            <span className="machines-nav-item active" aria-current="page" key={item.key}>
              <span>{number}</span>
              <strong>{item.label}</strong>
            </span>
          )
        }

        return (
          <a className="machines-nav-item" href={hrefs[item.key] || item.href} key={item.key}>
            <span>{number}</span>
            <span>{item.label}</span>
          </a>
        )
      })}
    </nav>
  )
}
