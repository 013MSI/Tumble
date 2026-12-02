import { useEffect, useState } from 'react'
import { getMachines } from './api'

const times = ['2:00 PM', '3:00 PM', '4:00 PM']

const dates = Array.from({ length: 3 }, (_, index) => {
  const day = new Date()
  day.setDate(day.getDate() + index + 1)
  return day.toLocaleDateString('en-CA')
})

function Book() {
  const machineId = new URLSearchParams(
    window.location.search
  ).get('machine')

  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [date, setDate] = useState(dates[0])
  const [time, setTime] = useState('2:00 PM')
  const [addDryer, setAddDryer] = useState(false)

  useEffect(() => {
    getMachines()
      .then(setMachines)
      .catch(() => setError('Unable to load machine details.'))
      .finally(() => setLoading(false))
  }, [])

  const machine = machines.find(
    (item) => String(item.machine_id) === machineId
  )

  const isDryer = machine?.type === 'dryer'

  const dryer = machines.find(
    (item) =>
      item.type === 'dryer' &&
      item.status === 'available' &&
      item.building_id === machine?.building_id
  )

  const bookingsUsed = addDryer && !isDryer && dryer ? 2 : 1

  if (loading) {
    return <p role="status">Loading machine details...</p>
  }

  if (error || !machine || machine.status !== 'available') {
    return (
      <main className="signup-page book-page">
        <p role="alert">{error || 'Machine is unavailable.'}</p>
        <a href="/machines">Back to machines</a>
      </main>
    )
  }

  return (
    <main className="signup-page book-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="signup-intro">
        <h1>Book a machine</h1>
        <p>Choose a slot that works for you.</p>
      </section>

      <section className="booking-summary">
        <h2>
          {isDryer ? 'Dryer' : 'Washer'} {machine.machine_id}
        </h2>
        <p>
          Building {machine.building_id} ·
          ${Number(machine.cost).toFixed(2)} / {machine.duration_min} min
        </p>
      </section>

      <section className="booking-date">
        <h2>Date</h2>
        <div className="booking-options">
          {dates.map((option) => (
            <button
              key={option}
              type="button"
              className={date === option ? 'selected' : ''}
              aria-pressed={date === option}
              onClick={() => setDate(option)}
            >
              {new Date(option + 'T12:00:00').toLocaleDateString(
                'en-US',
                { weekday: 'short', month: 'short', day: 'numeric' }
              )}
            </button>
          ))}
        </div>
      </section>

      <section className="booking-times">
        <h2>Preferred start time</h2>
        <div className="booking-options">
          {times.map((option) => (
            <button
              key={option}
              type="button"
              className={time === option ? 'selected' : ''}
              aria-pressed={time === option}
              onClick={() => setTime(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </section>

      {!isDryer && dryer && (
        <label className="booking-addon">
          <input
            type="checkbox"
            checked={addDryer}
            onChange={(event) => setAddDryer(event.target.checked)}
          />
          <span className="addon-check" aria-hidden="true">
            {addDryer ? '✓' : ''}
          </span>
          <span className="addon-details">
            <strong>Add Dryer {dryer.machine_id}</strong>
            <span>
              {dryer.duration_min} min ·
              +${Number(dryer.cost).toFixed(2)}
            </span>
          </span>
        </label>
      )}

      <section className="booking-capacity">
        <h2>Booking summary</h2>
        <p>
          {bookingsUsed} {bookingsUsed === 2 ? 'machines' : 'machine'} selected
        </p>
        <p>Time-slot availability is not confirmed yet.</p>
      </section>

      <button
        className="booking-continue"
        type="button"
        onClick={() => {
          const params = new URLSearchParams({
            machine: String(machine.machine_id),
            date,
            time,
            dryer: bookingsUsed === 2 ? String(dryer.machine_id) : 'false',
          })

          window.location.href = `/pay?${params.toString()}`
        }}
      >
        Continue to payment
      </button>

      <nav className="machines-nav" aria-label="Resident navigation">
        <a className="machines-nav-item" href="/machines">
          <span>01</span>
          <span>Machines</span>
        </a>

        <span className="machines-nav-item active" aria-current="page">
          <span>02</span>
          <strong>Book</strong>
        </span>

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

export default Book