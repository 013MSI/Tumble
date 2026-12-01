
import { useState } from 'react'

// Sample data 
const machines = [
  {
    id: 1,
    name: 'Washer 01',
    type: 'Washers',
    price: '$3.00',
    duration: '45 min cycle',
    status: 'Available',
    timing: 'Next slot · 2:00 PM',
    buttonStyle: 'primary',
  },
  {
    id: 2,
    name: 'Washer 02',
    type: 'Washers',
    price: '$3.00',
    duration: '45 min cycle',
    status: 'In use',
    timing: 'Available at 2:30 PM',
    buttonStyle: 'disabled',
  },
  {
    id: 3,
    name: 'Dryer 02',
    type: 'Dryers',
    price: '$2.50',
    duration: '40 min cycle',
    status: 'Available',
    timing: 'Next slot · 3:00 PM',
    buttonStyle: 'primary',
  },
]

function Machines() {
  const [filter, setFilter] = useState('All')

  const visibleMachines = machines.filter(
    (machine) => filter === 'All' || machine.type === filter
  )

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
        <h1>Maple House</h1>
        <p>Laundry room · Ground floor</p>
      </section>

      <div className="machine-filters" aria-label="Filter machines">
        {['All', 'Washers', 'Dryers'].map((option) => (
          <button
            key={option}
            type="button"
            className={filter === option ? 'selected' : ''}
            aria-pressed={filter === option}
            onClick={() => {
              setFilter(option)
            }}
          >
            {option}
          </button>
        ))}
      </div>

      <section className="machine-list" aria-label="Laundry machines">
        {visibleMachines.map((machine) => (
          <article className="machine-card" key={machine.id}>
            <div className="machine-card-top">
              <h2>{machine.name}</h2>
              <span className="machine-status">
                {machine.status}
              </span>
            </div>

            <p className="machine-details">
              {machine.price} <span>/</span> {machine.duration}
            </p>

            <div className="machine-card-bottom">
              <p>{machine.timing}</p>
              <button
                type="button"
                className={`machine-book ${machine.buttonStyle}`}
                disabled={machine.status === 'In use'}
                onClick={() => {
                  window.location.href = `/book?machine=${machine.id}`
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
