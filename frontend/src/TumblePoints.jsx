import { useEffect, useState } from 'react'
import { getTumblePoints } from './api'
import './TumblePoints.css'

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const names = { earned: 'Completed booking', redeemed: 'Points used', returned: 'Points returned' }

export default function TumblePoints() {
  const [wallet, setWallet] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    getTumblePoints().then((data) => {
      if (active) setWallet(data)
    }).catch((err) => {
      if (active) setError(err.message)
    })
    return () => { active = false }
  }, [])

  const balance = wallet?.balance ?? 0
  const towardNext = balance % 100
  return (
    <section className="points-wallet" aria-label="Tumble Points">
      <div className="points-wallet-heading">
        <h2>Tumble Points</h2>
        <span className="points-wallet-symbol" aria-hidden="true">✦</span>
      </div>
      {error ? (
        <p role="alert" className="points-wallet-error">{error}</p>
      ) : (
        <>
          <div className="points-wallet-summary">
            <div><strong>{wallet ? balance.toLocaleString() : '—'}</strong><span> points</span></div>
            <span className="points-wallet-value">{wallet ? `$${wallet.discount_value} value` : 'Loading…'}</span>
          </div>
          <div className="points-wallet-progress" role="progressbar" aria-label="Progress toward next 100 points"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={towardNext}>
            <span style={{ width: `${towardNext}%` }} />
          </div>
          <p className="points-wallet-meta">{wallet && balance === 0 ? 'Complete a paid cycle to earn 10 pts per $1' : wallet ? `${100 - towardNext} points to your next $1` : 'Earn 10 points for every $1 spent'}</p>
          {wallet?.activity?.length > 0 && (
            <details className="points-wallet-activity">
              <summary>Recent activity <span aria-hidden="true">⌄</span></summary>
              {wallet.activity.map((entry) => (
                <div className="points-wallet-entry" key={`${entry.booking_id}-${entry.event}`}>
                  <span>{names[entry.event] ?? entry.event} <small>{dateFormat.format(new Date(entry.created_at))}</small></span>
                  <strong>{entry.points > 0 ? '+' : ''}{entry.points}</strong>
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  )
}
