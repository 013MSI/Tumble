import { logout } from './api'
import { useUser } from './UserContext'

const navItems = [
  { section: 'Buildings', href: '/manager/buildings' },
  { section: 'Machines', href: '/manager/machines' },
  { section: 'Reports', href: '/manager/reports' },
  { section: 'Account', href: '/manager/settings' },
]

function ManagerLayout({ section, children }) {
  const { user } = useUser()

  async function handleLogout() {
    try {
      await logout()
    } finally {
      window.location.assign('/login')
    }
  }

  return (
    <div className="manager-shell">
      <aside className="manager-sidebar">
        <div className="manager-sidebar-top">
          <div className="manager-logo">Tumble</div>
        </div>

        <nav className="manager-sidebar-nav" aria-label="Manager navigation">
          <p className="manager-nav-heading">
            YOUR WORKSPACE
          </p>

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

        <div className="manager-sidebar-footer">
          <strong>{user?.building_name}</strong>
          <span>Building manager</span>
        </div>
      </aside>

      <div className="manager-main">
        <header className="manager-topbar">
          <span>WORKSPACE / {section.toUpperCase()}</span>
          <span className="manager-user">
            <a href="/manager/settings">{user?.name} · Manager</a>
            <button type="button" className="manager-logout" onClick={handleLogout}>
              Log out
            </button>
          </span>
        </header>

        <main className="manager-content">
          {children}
        </main>
      </div>
    </div>
  )
}

export default ManagerLayout
