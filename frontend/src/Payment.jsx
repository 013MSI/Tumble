
import { useState } from 'react'

const dateLabels = {
  'Tue 17': 'TUE, 17 NOV 2026',
  'Wed 18': 'WED, 18 NOV 2026',
  'Thu 19': 'THU, 19 NOV 2026',
}

const washerTimes = {
  '2:00 PM': '2:00–2:45 PM',
  '3:00 PM': '3:00–3:45 PM',
  '4:00 PM': '4:00–4:45 PM',
}

const dryerTimes = {
  '2:00 PM': '2:00–2:40 PM',
  '3:00 PM': '3:00–3:40 PM',
  '4:00 PM': '4:00–4:40 PM',
}

const addonDryerTimes = {
  '2:00 PM': '3:00–3:40 PM',
  '3:00 PM': '4:00–4:40 PM',
  '4:00 PM': '5:00–5:40 PM',
}

function Payment() {
  const [message, setMessage] = useState('')

  const params = new URLSearchParams(window.location.search)
  const isDryer = params.get('machine') === '3'
  const date = dateLabels[params.get('date')]
    ? params.get('date')
    : 'Tue 17'
  const time = washerTimes[params.get('time')]
    ? params.get('time')
    : '2:00 PM'
  const addDryer = !isDryer && params.get('dryer') !== 'false'

  // Frontend-only sample booking information.
  const bookedMachines = isDryer
    ? [
        {
          name: 'Dryer 02',
          price: 2.5,
          time: dryerTimes[time],
          duration: '40 min',
        },
      ]
    : [
        {
          name: 'Washer 01',
          price: 3,
          time: washerTimes[time],
          duration: '45 min',
        },
        ...(addDryer
          ? [
              {
                name: 'Dryer 02',
                price: 2.5,
                time: addonDryerTimes[time],
                duration: '40 min',
              },
            ]
          : []),
      ]

  const total = bookedMachines.reduce(
    (sum, machine) => sum + machine.price,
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
          One payment.{' '}
          {bookedMachines.length === 2
            ? 'Two machines reserved.'
            : 'One machine reserved.'}
        </p>
      </section>

      <section className="payment-summary">
        <h2 className="payment-date">{dateLabels[date]}</h2>

        {bookedMachines.map((machine, index) => (
          <div className="payment-machine" key={machine.name}>
            {index > 0 && <hr className="payment-separator" />}

            <div className="payment-machine-heading">
              <h3>{machine.name}</h3>
              <span>${machine.price.toFixed(2)}</span>
            </div>

            <p>
              {machine.time} · {machine.duration}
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

        <p>No extra booking fees.</p>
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

        <a className="machines-nav-item active" href="/book">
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
