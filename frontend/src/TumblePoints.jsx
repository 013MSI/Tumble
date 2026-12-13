import { useLayoutEffect, useRef, useState } from 'react'
import { buildingFormat } from './buildingTime'
import { money } from './cart'
import ManagerIcon from './ManagerIcon'
import './TumblePoints.css'

const dateFormat = buildingFormat({ month: 'short', day: 'numeric', year: 'numeric' })
const changeFormat = new Intl.NumberFormat('en-US', { signDisplay: 'always' })
const names = { earned: 'Completed booking', redeemed: 'Points used', returned: 'Points returned' }
const previewCount = 3

function RecentActivity({ activity }) {
  const [expanded, setExpanded] = useState(false)
  const entries = expanded ? activity : activity.slice(0, previewCount)

  return (
    <section className="points-activity">
      <h3>Recent activity</h3>
      {activity.length === 0 ? (
        <p>Your first points will appear here after a completed cycle paid in full by card.</p>
      ) : (
        <ul id="points-entries">
          {entries.map(entry => (
            <li key={entry.booking_id + '-' + entry.event}>
              <a href={'/history?booking=' + entry.booking_id}>
                <span>{names[entry.event]}</span>
                <time dateTime={entry.created_at}>{dateFormat.format(new Date(entry.created_at))}</time>
                <strong>{changeFormat.format(entry.points)} pts</strong>
                <ManagerIcon name="chevron-right" size={15} />
              </a>
            </li>
          ))}
        </ul>
      )}
      {activity.length > previewCount && (
        <button type="button" className="points-more" aria-expanded={expanded} aria-controls="points-entries"
          onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show less' : 'View more activity'}
          <ManagerIcon name="chevron-down" size={16} />
        </button>
      )}
    </section>
  )
}

function Balance({ wallet }) {
  const { balance, discount_value } = wallet
  const progress = balance % 100
  const remaining = 100 - progress

  return (
    <div className="points-balance">
      <div className="points-value">
        <span><strong>{balance.toLocaleString()}</strong> {balance === 1 ? 'point' : 'points'}</span>
        <span>{money.format(discount_value)} value</span>
      </div>
      <div className="points-progress" role="progressbar" aria-label="Progress toward the next dollar"
        aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: progress + '%' }} />
      </div>
      <p>{remaining} {remaining === 1 ? 'point' : 'points'} to your next $1</p>
    </div>
  )
}

export default function TumblePoints({ wallet, error, refresh, onClose }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  useLayoutEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
  }, [])

  // A successful retry removes the focused button. Keep keyboard navigation
  // inside the panel without taking focus from another dialog on top.
  useLayoutEffect(() => {
    if (dialog.current.open && document.activeElement === document.body) closeButton.current.focus()
  }, [error, wallet])

  return (
    <dialog ref={dialog} className="points-dialog" aria-labelledby="points-title" onClose={onClose}
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}>
      <div className="points-content">
        <header>
          <h2 id="points-title"><ManagerIcon name="gift" /> Tumble Points</h2>
          <button type="button" className="points-close" aria-label="Close Tumble Points" ref={closeButton}
            onClick={() => dialog.current.close()}>
            <ManagerIcon name="close" />
          </button>
        </header>

        {!wallet && !error && <p role="status">Loading Tumble Points…</p>}
        {error && (
          <div className="points-error" role="alert">
            {error.status === 401 ? <a href="/login">Log in to see your points</a> : (
              <>
                <p>{wallet ? 'Couldn’t refresh your points. Showing your last balance.' : error.message}</p>
                <button type="button" onClick={refresh}>Try again</button>
              </>
            )}
          </div>
        )}
        {wallet && (
          <>
            <Balance wallet={wallet} />
            <RecentActivity activity={wallet.activity} />
          </>
        )}
        <details className="points-guide" onToggle={event => {
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' })
        }}>
          <summary>How it works <ManagerIcon name="chevron-down" size={16} /></summary>
          <p>Earn <strong>10 points per $1</strong> on completed cycles when you pay for the entire order by card.</p>
          <p>Select <strong>Use Tumble Points</strong> at checkout. Every point saves 1¢, so 100 points save $1.
            You can use fewer than 100 points, too.</p>
        </details>
      </div>
    </dialog>
  )
}
