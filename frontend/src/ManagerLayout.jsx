import LogoutButton from './LogoutButton'

const navItems = [
  { section: 'Buildings', href: '/manager/buildings' },
  { section: 'Machines', href: '/manager/machines' },
  { section: 'Reports', href: '/manager/reports' },
  { section: 'Account', href: '/manager/settings' },
]

function ManagerLayout({ section, children }) {

  return (
    <div className="manager-shell">
      <aside className="manager-sidebar">
        <div className="manager-sidebar-top">
          <div className="manager-logo"><img src="/tumble-logo.png" width="28" height="28" alt="" />Tumble</div>
        </div>

        <nav className="manager-sidebar-nav" aria-label="Manager navigation">

          {navItems.map((item) => (
            <a
              key={item.section}
              href={item.href}
              className={`manager-nav-item ${
                section === item.section ? 'manager-nav-active' : ''
              }`}
              aria-current={section === item.section ? 'page' : undefined}
            >
              {item.section}
            </a>
          ))}
        </nav>

      </aside>

      <div className="manager-main">
        <header className="manager-topbar">
          <LogoutButton className="manager-logout" />
        </header>

        <main className="manager-content">
          {children}
        </main>
      </div>
    </div>
  )
}

export default ManagerLayout
