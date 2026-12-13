import { useEffect, useState } from 'react'
import { getManagerNotifications, getMe, markManagerNotificationsRead, switchBuilding } from './api'
import { notifyBookingUpdate, subscribeToExternalUpdates } from './bookingUpdates'
import { useManagerBuildings } from './useManagerBuildings'
import LogoutButton from './LogoutButton'
import { initials } from './managerData'
import ManagerIcon from './ManagerIcon'
import NotificationsBell from './NotificationsBell'
import { useUser } from './UserContext'
import './ManagerLayout.css'

const navItems = [
  { section: 'Overview', href: '/manager/overview', icon: 'home' },
  { section: 'Machines', href: '/manager/machines', icon: 'machines' },
  { section: 'Problems', href: '/manager/problems', icon: 'alert' },
  { section: 'Buildings', href: '/manager/buildings', icon: 'building' },
  { section: 'Reports', href: '/manager/reports', icon: 'reports' },
  { section: 'Account', href: '/manager/settings', icon: 'user' },
]

function Brand() {
  return (
    <a className="brand manager-brand" href="/manager/overview">
      <img src="/tumble-logo.png" width="34" height="34" alt="" /> Tumble
    </a>
  )
}

function clearMachineSelection() {
  if (window.location.pathname === '/manager/machines') {
    window.history.replaceState(window.history.state, '', window.location.pathname)
  }
}

function BuildingSwitcher() {
  const { user, setUser } = useUser()
  const { buildings, error: listError } = useManagerBuildings()
  const [busy, setBusy] = useState(false)
  const [switchError, setSwitchError] = useState('')
  const error = switchError || listError

  async function select(event) {
    const id = Number(event.target.value)
    setBusy(true)
    setSwitchError('')
    try {
      await switchBuilding(id)
      const building = buildings.find(row => row.building_id === id)
      clearMachineSelection()
      setUser({ ...user, building_id: id, building_name: building.name })
      notifyBookingUpdate()
    } catch (err) {
      setSwitchError(err.message)
      setBusy(false)
    }
  }

  const options = buildings ?? [{ building_id: user.building_id, name: user.building_name }]
  return (
    <div className="manager-switcher">
      <label>
        <ManagerIcon name="building" />
        <select aria-label="Active building" value={user.building_id} disabled={busy || !buildings}
          title={user.building_name} onChange={select}>
          {options.map(item => (
            <option key={item.building_id} value={item.building_id}>{item.name}</option>
          ))}
        </select>
        <ManagerIcon name="chevron-down" size={18} />
      </label>
      {error && <p role="alert">{error} <a href="/manager/buildings">Buildings</a></p>}
    </div>
  )
}

function ManagerLayout({ section, actions, children }) {
  const { user, setUser } = useUser()
  const switchable = section === 'Overview' || section === 'Machines'

  // The server stores the active building on the account. A change in a
  // second tab must also dismiss editors for the previous building here.
  useEffect(() => {
    let request = 0
    async function sync() {
      const id = ++request
      try {
        const account = await getMe()
        if (id !== request) return
        if (!account || account.id !== user.id || account.role !== user.role) {
          window.location.reload()
        } else if (account.building_id !== user.building_id || account.building_name !== user.building_name) {
          if (account.building_id !== user.building_id) clearMachineSelection()
          setUser(account)
        }
      } catch {
        // A transient connection error can be retried on the next focus.
      }
    }
    const unsubscribe = subscribeToExternalUpdates(sync)
    return () => {
      request++
      unsubscribe()
    }
  }, [user, setUser])

  return (
    <div className="manager-shell">
      <a href="#manager-content" className="manager-skip">Skip to content</a>
      <aside className="manager-sidebar">
        <Brand />
        <nav aria-label="Manager navigation">
          {navItems.map(item => (
            <a key={item.section} href={item.href} className="machines-nav-item"
              aria-current={section === item.section ? 'page' : undefined}>
              <ManagerIcon name={item.icon} /> {item.section}
            </a>
          ))}
        </nav>
        <div className="manager-identity">
          <span aria-hidden="true">{initials(user.name)}</span>
          <a href="/manager/settings">{user.name}</a>
          <LogoutButton className="resident-account-link manager-signout" />
        </div>
      </aside>
      <div className="manager-main container">
        <header className="manager-topbar">
          <Brand />
          {/* The sidebar's Log out is hidden once the sidebar becomes a tab bar. */}
          <LogoutButton className="resident-account-link manager-topbar-signout" />
          <NotificationsBell load={getManagerNotifications} markRead={markManagerNotificationsRead} />
          <h1>{section}</h1>
          {switchable && <BuildingSwitcher key={user.building_id} />}
          {actions && <div className="manager-actions">{actions}</div>}
        </header>
        <main className="manager-content" id="manager-content" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  )
}

export default ManagerLayout
