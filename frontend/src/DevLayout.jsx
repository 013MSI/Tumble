import LogoutButton from './LogoutButton'
import { initials } from './managerData'
import ManagerIcon from './ManagerIcon'
import { useUser } from './UserContext'
import './ManagerLayout.css'
import './Reports.css'
import './DevDashboard.css'

const navItems = [
  { section: 'Overview', href: '/dev', icon: 'home' },
  { section: 'Buildings', href: '/dev/buildings', icon: 'building' },
]

function Brand() {
  return (
    <a className="brand manager-brand" href="/dev">
      <img src="/tumble-logo.png" width="34" height="34" alt="" /> Tumble
    </a>
  )
}

// The developer pages reuse the manager shell. query keeps the chosen period across pages.
function DevLayout({ section, title = section, query = '', actions, children }) {
  const { user } = useUser()
  return (
    <div className="manager-shell dev-shell">
      <a href="#dev-content" className="manager-skip">Skip to content</a>
      <aside className="manager-sidebar">
        <Brand />
        <nav aria-label="Developer navigation">
          {navItems.map(item => (
            <a key={item.section} href={item.href + query} className="machines-nav-item"
              aria-current={section === item.section ? 'page' : undefined}>
              <ManagerIcon name={item.icon} /> {item.section}
            </a>
          ))}
        </nav>
        <div className="manager-identity">
          <span aria-hidden="true">{initials(user.name)}</span>
          <p className="dev-identity-name">{user.name}<small>Developer</small></p>
          <LogoutButton className="resident-account-link manager-signout" />
        </div>
      </aside>
      <div className="manager-main container">
        <header className="manager-topbar">
          <Brand />
          <LogoutButton className="resident-account-link manager-topbar-signout" />
          <h1>{title}</h1>
          {actions && <div className="manager-actions">{actions}</div>}
        </header>
        <main className="manager-content" id="dev-content" tabIndex={-1}>
          <div className="report-content dev-content">{children}</div>
        </main>
      </div>
    </div>
  )
}

export default DevLayout
