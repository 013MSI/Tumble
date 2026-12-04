import './App.css'
import Signup from './Signup'
import Login from './Login'
import Machines from './Machines'
import Book from './Book'
import Payment from './Payment'
import History from './History'
import RegisterBuilding from './RegisterBuilding'
import ManageMachines from './ManageMachines'
import Reports from './Reports'

function App() {
  if (window.location.pathname === '/login') {
  return <Login />
  }

  if (window.location.pathname === '/machines') {
  return <Machines />
  }

  if (window.location.pathname === '/book') {
  return <Book />
  }

  if (window.location.pathname === '/pay') {
  return <Payment />
  }

  if (window.location.pathname === '/history') {
  return <History />
  }

  if (window.location.pathname === '/manager/buildings') {
  return <RegisterBuilding />
  }

  if (window.location.pathname === '/manager/machines') {
  return <ManageMachines />
  }

  if (window.location.pathname === '/manager/reports') {
  return <Reports />
  }

  return <Signup />
}

export default App
