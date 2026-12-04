import { useEffect, useState } from 'react'
import './App.css'
import { getMe, homePathFor } from './api'
import { UserContext } from './UserContext'
import Signup from './Signup'
import Login from './Login'
import Machines from './Machines'
import Book from './Book'
import Payment from './Payment'
import History from './History'
import Settings from './Settings'
import RegisterBuilding from './RegisterBuilding'
import ManageMachines from './ManageMachines'
import Reports from './Reports'

// Pages for people who are not logged in.
const publicPages = {
  '/': Signup,
  '/login': Login,
}

const residentPages = {
  '/machines': Machines,
  '/book': Book,
  '/pay': Payment,
  '/history': History,
  '/settings': Settings,
}

const managerPages = {
  '/manager/buildings': RegisterBuilding,
  '/manager/machines': ManageMachines,
  '/manager/reports': Reports,
  '/manager/settings': Settings,
}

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

  useEffect(() => {
    getMe()
      .then(setUser)
      .catch((err) => {
        setError(err.message)
        setUser(null)
      })
  }, [])

  if (user === undefined) {
    return null
  }

  const path = window.location.pathname

  if (!user) {
    const Page = publicPages[path]
    if (!Page) return <Redirect to="/login" />
    return <Page serverError={error} />
  }

  // Logged in: each role only sees its own pages.
  const pages = user.role === 'manager' ? managerPages : residentPages
  const Page = pages[path]
  if (!Page) return <Redirect to={homePathFor(user)} />

  return (
    <UserContext.Provider value={{ user, setUser }}>
      <Page />
    </UserContext.Provider>
  )
}

export default App
