
import { useState } from 'react'

// Sample records
const bookings = [
  {
    id: 1,
    machine: 'Washer 01',
    date: 'Mon, 16 Nov',
    time: '2:00–2:45 PM',
    status: 'Completed',
  },
  {
    id: 2,
    machine: 'Dryer 02',
    date: 'Mon, 16 Nov',
    time: '3:00–3:40 PM',
    status: 'Completed',
  },
  {
    id: 3,
    machine: 'Washer 02',
    date: 'Thu, 12 Nov',
    time: '10:00–10:45 AM',
    status: 'Completed',
  },
]

const payments = [
  {
    id: 1,
    amount: '$5.50',
    date: 'Paid 16 Nov 2026',
    machines: 'Washer 01 + Dryer 02',
    status: 'Paid',
  },
  {
    id: 2,
    amount: '$3.00',
    date: 'Paid 12 Nov 2026',
    machines: 'Washer 02',
    status: 'Paid',
  },
  {
    id: 3,
    amount: '$2.50',
    date: 'Paid 12 Nov 2026',
    machines: 'Dryer 01',
    status: 'Paid',
  },
]

function History() {
  const [activeTab, setActiveTab] = useState('bookings')

  return (
    <main className="signup-page history-page">
      <div className="phone-status" aria-hidden="true">
        <span>9:41</span>
        <span>5G · 100%</span>
      </div>

      <header className="signup-header">
        <div className="brand">Tumble</div>
        <span className="resident-label">RESIDENT</span>
      </header>

      <section className="signup-intro">
        <h1>Your history</h1>
        <p>Bookings and payments, all in one place.</p>
      </section>

      <div className="history-tabs" aria-label="History type">
        <button
          type="button"
          className={activeTab === 'bookings' ? 'selected' : ''}
          aria-pressed={activeTab === 'bookings'}
          onClick={() => setActiveTab('bookings')}
        >
          Bookings
        </button>

        <button
          type="button"
          className={activeTab === 'payments' ? 'selected' : ''}
          aria-pressed={activeTab === 'payments'}
          onClick={() => setActiveTab('payments')}
        >
          Payments
        </button>
      </div>

      <section className="history-records" aria-live="polite">
        <h2 className="history-month">NOVEMBER 2026</h2>

        <div className="history-list">
          {activeTab === 'bookings'
            ? bookings.map((booking) => (
                <article
                  className="history-card"
                  key={booking.id}
                >
                  <div className="history-card-heading">
                    <h3>{booking.machine}</h3>
                    <span className="history-status">
                      {booking.status}
                    </span>
                  </div>

                  <p className="history-date">{booking.date}</p>
                  <p className="history-detail">{booking.time}</p>
                </article>
              ))
            : payments.map((payment) => (
                <article
                  className="history-card"
                  key={payment.id}
                >
                  <div className="history-card-heading">
                    <h3 className="history-amount">
                      {payment.amount}
                    </h3>
                    <span className="history-status">
                      {payment.status}
                    </span>
                  </div>

                  <p className="history-date">{payment.date}</p>
                  <p className="history-detail">
                    {payment.machines}
                  </p>
                </article>
              ))}
        </div>
      </section>

      <a className="history-book-button" href="/book">
        Book a machine
      </a>

      <nav className="machines-nav" aria-label="Resident navigation">
        <a className="machines-nav-item" href="/machines">
          <span>01</span>
          <span>Machines</span>
        </a>

        <a className="machines-nav-item" href="/book">
          <span>02</span>
          <span>Book</span>
        </a>

        <span
          className="machines-nav-item active"
          aria-current="page"
        >
          <span>03</span>
          <strong>History</strong>
        </span>

        <div className="home-indicator" aria-hidden="true" />
      </nav>
    </main>
  )
}

export default History
