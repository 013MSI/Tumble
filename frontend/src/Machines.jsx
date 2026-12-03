import { useEffect, useState } from 'react'
import { getMachines } from './api'

function Machines() {
  const [filter, setFilter] = useState('All')
  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function loadMachines() {
    setLoading(true)
    setError('')

    try {
      const data = await getMachines()
      setMachines(data)
    } catch {
      setError('Unable to load machines. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
  let active = true

  getMachines()
    .then((data) => {
      if (active) setMachines(data)
    })
    .catch(() => {
      if (active) setError('Unable to load machines. Please try again.')
    })
    .finally(() => {
      if (active) setLoading(false)
    })

  return () => {
    active = false
  }
}, [])

  const visibleMachines = machines.filter(
    (machine) =>
      filter === 'All' ||
      (filter === 'Washers' && machine.type === 'washer') ||
      (filter === 'Dryers' && machine.type === 'dryer')
  )

  const statusLabels = {
    available: 'Available',
    in_use: 'In use',
    out_of_order: 'Out of order',
  }

  return (
    <main className="signup-page machines-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="machines-heading">
        <h1>Laundry machines</h1>
        <p>Machine availability</p>
      </section>

      <div className="machine-filters" aria-label="Filter machines">
        {['All', 'Washers', 'Dryers'].map((option) => (
          <button
            key={option}
            type="button"
            className={filter === option ? 'selected' : ''}
            aria-pressed={filter === option}
            onClick={() => setFilter(option)}
          >
            {option}
          </button>
        ))}
      </div>

      <section className="machine-list" aria-label="Laundry machines">
        {loading && <p role="status">Loading machines...</p>}

        {error && (
          <div>
            <p role="alert">{error}</p>
            <button type="button" onClick={loadMachines}>
              Try again
            </button>
          </div>
        )}

        {!loading && !error && visibleMachines.length === 0 && (
          <p>No machines found.</p>
        )}

        {!loading && !error && visibleMachines.map((machine) => (
          <article className="machine-card" key={machine.machine_id}>
            <div className="machine-card-top">
              <h2>
                {machine.type === 'washer' ? 'Washer' : 'Dryer'}{' '}
                {machine.machine_id}
              </h2>
              <span className="machine-status">
                {statusLabels[machine.status]}
              </span>
            </div>

            <p className="machine-details">
              ${Number(machine.cost).toFixed(2)} <span>/</span>{' '}
              {machine.duration_min} min cycle
            </p>

            <div className="machine-card-bottom">
              <p>Building {machine.building_id}</p>
              <button
                type="button"
                className={`machine-book ${
                  machine.status === 'available' ? 'primary' : 'disabled'
                }`}
                disabled={machine.status !== 'available'}
                onClick={() => {
                  window.location.href = `/book?machine=${machine.machine_id}`
                }}
              >
                Book
              </button>
            </div>
          </article>
        ))}
      </section>

      <nav className="machines-nav" aria-label="Resident navigation">
        <span className="machines-nav-item active" aria-current="page">
          <span>01</span>
          <strong>Machines</strong>
        </span>

        <button
          type="button"
          className="machines-nav-item"
          onClick={() => {
            window.location.href = '/book'
          }}
        >
          <span>02</span>
          <span>Book</span>
        </button>

        <button
          type="button"
          className="machines-nav-item"
          onClick={() => {
            window.location.href = '/history'
          }}
        >
          <span>03</span>
          <span>History</span>
        </button>

        <div className="home-indicator" aria-hidden="true" />
      </nav>
    </main>
  )
}

export default Machines