import { useEffect, useRef, useState } from 'react'
import './App.css'
import { getMe, homePathFor } from './api'
import { UserContext } from './UserContext'
import Signup from './Signup'
import Login from './Login'
import Machines from './Machines'
import Book from './Book'
import AssistantWidget from './Assistant'
import Cart from './Cart.jsx'
import CartProvider from './CartProvider'
import PointsProvider from './PointsProvider'
import Payment from './Payment'
import History from './History'
import Settings from './Settings'
import Buildings from './Buildings'
import ManageMachines from './ManageMachines'
import ManagerProblems from './ManagerProblems'
import Reports from './Reports'
import Overview from './Overview'
import DevOverview from './DevOverview'
import DevBuildings from './DevBuildings'
import DevBuilding from './DevBuilding'

// Pages for people who are not logged in.
const publicPages = {
  '/': Signup,
  '/login': Login,
}

const residentPages = {
  '/machines': Machines,
  '/book': Book,
  '/cart': Cart,
  '/pay': Payment,
  '/history': History,
  '/settings': Settings,
}

const managerPages = {
  '/manager/overview': Overview,
  '/manager/buildings': Buildings,
  '/manager/machines': ManageMachines,
  '/manager/problems': ManagerProblems,
  '/manager/reports': Reports,
  '/manager/settings': Settings,
}

// Tumble's own team: revenue and adoption across every building.
const developerPages = {
  '/dev': DevOverview,
  '/dev/buildings': DevBuildings,
  '/dev/building': DevBuilding,
}

const pagesByRole = { tenant: residentPages, manager: managerPages, developer: developerPages }

function Redirect({ to }) {
  useEffect(() => {
    window.location.replace(to)
  }, [to])
  return null
}

function App() {
  // undefined = still checking, null = logged out, object = logged in.
  const [user, setUser] = useState(undefined)
  const [error, setError] = useState('')
  const [path, setPath] = useState(window.location.pathname)
  const machinesTitle = useRef(null)

  useEffect(() => {
    getMe()
      .then(setUser)
      .catch((err) => {
        setError(err.message)
        setUser(null)
      })
  }, [])

  // Keep the back/forward buttons working for in-app page switches.
  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Switch between public pages (sign up <-> log in) without a reload.
  function navigate(to) {
    if (to === path) return
    window.history.pushState(null, '', to)
    setPath(to)
    window.scrollTo(0, 0)
  }

  if (user === undefined) {
    return null
  }

  if (!user) {
    const Page = publicPages[path]
    if (!Page) return <Redirect to="/login" />
    return <Page serverError={error} onNavigate={navigate} />
  }

  // Logged in: each role only sees its own pages.
  if (user.role === 'tenant' && path === '/rewards') return <Redirect to="/settings#points" />
  const pages = pagesByRole[user.role] ?? residentPages
  const Page = pages[path]
  if (!Page) return <Redirect to={homePathFor(user)} />

  return (
    <UserContext.Provider value={{ user, setUser }}>
      {user.role === 'tenant' ? (
        <CartProvider key={user.id}>
          <PointsProvider path={path}>
            <Page machinesTitle={machinesTitle} />
          </PointsProvider>
          {/* Book, Cart and Account put the helper beside the title on small screens. */}
          {(path === '/machines' || path === '/history') && (
            <AssistantWidget introTitle={path === '/machines' ? machinesTitle : null} />
          )}
        </CartProvider>
      ) : <Page />}
    </UserContext.Provider>
  )
}

export default App
