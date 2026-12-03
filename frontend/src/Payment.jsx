import { useEffect, useState } from 'react'
import { getMachines } from './api'

const times = ['2:00 PM', '3:00 PM', '4:00 PM']

function Payment() {
  const [message, setMessage] = useState('')
  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const params = new URLSearchParams(window.location.search)
  const machineId = params.get('machine')
  const dryerId = params.get('dryer')
  const date = params.get('date')
  const time = params.get('time')

  useEffect(() => {
    getMachines()
      .then(setMachines)
      .catch(() => setError('Unable to load booking details.'))
      .finally(() => setLoading(false))
  }, [])

  const machine = machines.find(
    (item) => String(item.machine_id) === machineId
  )

  const addDryer = dryerId && dryerId !== 'false'

  const dryer = machines.find(
    (item) => String(item.machine_id) === dryerId
  )

  const validDryer =
    !addDryer ||
    (dryer &&
      machine?.type === 'washer' &&
      dryer.type === 'dryer' &&
      dryer.status === 'available' &&
      dryer.building_id === machine.building_id)

  const selectedDate = new Date(date + 'T12:00:00')
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const validDate =
    date &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(selectedDate.getTime()) &&
    selectedDate.toLocaleDateString('en-CA') === date &&
    selectedDate >= today

  if (loading) {
    return <p role="status">Loading booking details...</p>
  }

  if (
    error ||
    !machine ||
    machine.status !== 'available' ||
    !validDryer ||
    !validDate ||
    !times.includes(time)
  ) {
    return (
      <main className="signup-page payment-page">
        <p role="alert">
          {error || 'Invalid or unavailable booking.'}
        </p>
        <a href="/machines">Back to machines</a>
      </main>
    )
  }

  const bookedMachines = addDryer
    ? [machine, dryer]
    : [machine]

  const total = bookedMachines.reduce(
    (sum, item) => sum + Number(item.cost),
    0
  )

  const totalFormatted = `$${total.toFixed(2)}`

  return (
    <main className="signup-page payment-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="signup-intro">
        <h1>Review &amp; pay</h1>
        <p>
          {bookedMachines.length} machine(s) selected.
          Reservation not confirmed yet.
        </p>
      </section>

      <section className="payment-summary">
        <h2 className="payment-date">
          {selectedDate.toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
        </h2>

        {bookedMachines.map((item, index) => (
          <div className="payment-machine" key={item.machine_id}>
            {index > 0 && <hr className="payment-separator" />}

            <div className="payment-machine-heading">
              <h3>
                {item.type === 'dryer' ? 'Dryer' : 'Washer'}{' '}
                {item.machine_id}
              </h3>
              <span>${Number(item.cost).toFixed(2)}</span>
            </div>

            <p>
              {index === 0 ? time : 'After washer cycle'}
              {' · '}{item.duration_min} min
            </p>
          </div>
        ))}
      </section>

      <section className="payment-method">
        <h2>Payment method</h2>

        <button
          type="button"
          className="payment-method-button"
          onClick={() =>
            setMessage(
              'Card entry will be connected during payment integration.'
            )
          }
        >
          <span>Add a debit or credit card</span>
          <span className="payment-plus" aria-hidden="true">+</span>
        </button>
      </section>

      <section className="payment-total">
        <div className="payment-total-row">
          <span>Total amount</span>
          <strong>{totalFormatted}</strong>
        </div>

        <p>Estimated booking total.</p>
      </section>

      <button
        type="button"
        className="payment-submit"
        onClick={() =>
          setMessage(
            'Payment processing is not connected yet. This is a frontend preview.'
          )
        }
      >
        Pay {totalFormatted}
      </button>

      {message && (
        <p className="payment-notice" role="status">
          {message}
        </p>
      )}

      <nav className="machines-nav" aria-label="Resident navigation">
        <a className="machines-nav-item" href="/machines">
          <span>01</span>
          <span>Machines</span>
        </a>

        <a
          className="machines-nav-item active"
          href={`/book?machine=${machineId}`}
        >
          <span>02</span>
          <strong>Book</strong>
        </a>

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

export default Payment