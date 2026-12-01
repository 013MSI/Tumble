
import { useState } from 'react'

const dates = ['Tue 17', 'Wed 18', 'Thu 19']
const times = ['2:00 PM', '3:00 PM', '4:00 PM']

const dryerTimes = {
  '2:00 PM': '3:00–3:40 PM',
  '3:00 PM': '4:00–4:40 PM',
  '4:00 PM': '5:00–5:40 PM',
}

function Book() {
  // Use the selected machine when arriving from Screen 03.
  const isDryer =
    new URLSearchParams(window.location.search).get('machine') === '3'

  const machine = isDryer
    ? { name: 'Dryer 02', price: '$2.50', duration: '40 min' }
    : { name: 'Washer 01', price: '$3.00', duration: '45 min' }

  const [date, setDate] = useState('Tue 17')
  const [time, setTime] = useState(isDryer ? '3:00 PM' : '2:00 PM')
  const [addDryer, setAddDryer] = useState(!isDryer)

  const bookingsUsed = addDryer && !isDryer ? 2 : 1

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
        <h2>{machine.name}</h2>
        <p>Maple House · {machine.price} / {machine.duration}</p>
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
              {option}
            </button>
          ))}
        </div>
        <p>November 2026</p>
      </section>

      <section className="booking-times">
        <h2>Available start times</h2>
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

      {!isDryer && (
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
            <strong>Add Dryer 02</strong>
            <span>{dryerTimes[time]} · +$2.50</span>
          </span>
        </label>
      )}

      <section className="booking-capacity">
        <h2>3 bookings remaining this week</h2>
        <p>
          This {bookingsUsed === 2 ? 'pair' : 'booking'} uses{' '}
          {bookingsUsed} · {3 - bookingsUsed} remaining after booking
        </p>
      </section>

      <button
        className="booking-continue"
        type="button"
        onClick={() => {
         const params = new URLSearchParams({
            machine: isDryer ? '3' : '1',
            date,
            time,
            dryer: String(addDryer && !isDryer),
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
