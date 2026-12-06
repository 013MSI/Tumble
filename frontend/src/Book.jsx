import { useEffect, useState } from 'react'
import { getMachines } from './api'
import { ResidentHeader, ResidentNav } from './ResidentLayout'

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

  // No machine chosen yet (e.g. the Book tab), or the chosen one can't be
  // booked: let the resident pick from the machines that are available.
  if (error || !machine || machine.status !== 'available') {
    const available = machines.filter((item) => item.status === 'available')
    const groups = [
      { label: 'Washers', items: available.filter((item) => item.type === 'washer') },
      { label: 'Dryers', items: available.filter((item) => item.type === 'dryer') },
    ].filter((group) => group.items.length > 0)

    let notice = ''
    if (error) notice = error
    else if (machineId) notice = 'That machine isn’t available to book right now. Pick another one below.'

    return (
      <main className="signup-page book-page book-picker-page">
        <ResidentHeader />

        <section className="signup-intro">
          <h1>Book a machine</h1>
        </section>

        {notice && (
          <p className="book-picker-notice" role="alert">
            {notice}
          </p>
        )}

        {!error && groups.length === 0 && (
          <div className="book-picker-empty">
            <p>No machines are available right now.</p>
            <a href="/machines">See all machines</a>
          </div>
        )}

        {groups.map((group) => (
          <section className="book-picker-group" key={group.label} aria-label={group.label}>
            <h2>{group.label}</h2>
            <div className="book-picker-list">
              {group.items.map((item) => (
                <a
                  className="book-picker-item"
                  href={`/book?machine=${item.machine_id}`}
                  key={item.machine_id}
                >
                  <span className="book-picker-name">
                    {item.type === 'washer' ? 'Washer' : 'Dryer'} {item.machine_id}
                  </span>
                  <span className="book-picker-meta">
                    ${Number(item.cost).toFixed(2)} · {item.duration_min} min · Building {item.building_id}
                  </span>
                  <span className="book-picker-arrow" aria-hidden="true">→</span>
                </a>
              ))}
            </div>
          </section>
        ))}

        <ResidentNav active="book" />
      </main>
    )
  }

  return (
    <main className="signup-page book-page">
      <ResidentHeader />

      <section className="signup-intro">
        <h1>Book a machine</h1>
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

      <div className="checkout-aside">

      <section className="booking-capacity">
        <h2>Booking summary</h2>

      <p>
        <strong>Machines: </strong>
        {isDryer ? 'Dryer' : 'Washer'} {machine.machine_id}
        {bookingsUsed === 2 && ` + Dryer ${dryer.machine_id}`}
      </p>

      <p>
        <strong>Date: </strong>
        {new Date(date + 'T12:00:00').toLocaleDateString(
          'en-US',
          { weekday: 'short', month: 'short', day: 'numeric' }
       )}
      </p>

      <p>
        <strong>Preferred start: </strong>
        {time}
      </p>

      <p>
        <strong>Machine subtotal: </strong>
        ${(
          Number(machine.cost) +
          (bookingsUsed === 2 ? Number(dryer.cost) : 0)
        ).toFixed(2)}
      </p>

      <p className="booking-summary-note">
        Not reserved yet. Availability is not verified on this screen.
     </p>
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
      </div>

      <ResidentNav active="book" />
    </main>
  )
}

export default Book