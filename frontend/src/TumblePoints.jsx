import { useLayoutEffect, useRef, useState } from 'react'
import { buildingFormat } from './buildingTime'
import { money } from './cart'
import ManagerIcon from './ManagerIcon'
import './TumblePoints.css'

const dateFormat = buildingFormat({ month: 'short', day: 'numeric', year: 'numeric' })
const changeFormat = new Intl.NumberFormat('en-US', { signDisplay: 'always' })
const events = {
  earned: { label: 'Cycle completed', icon: 'check' },
  redeemed: { label: 'Points used', icon: 'gift' },
  returned: { label: 'Points returned', icon: 'history' },
}
const previewCount = 3

function RecentActivity({ activity }) {
  const [expanded, setExpanded] = useState(false)
  const entries = expanded ? activity : activity.slice(0, previewCount)

  if (!activity.length) {
    return (
      <section className="points-activity points-empty">
        <h3>Earn your first points</h3>
        <p>Pay for your entire order by card. A $2.50 cycle earns 25 points when it finishes.</p>
      </section>
    )
  }

  return (
    <section className="points-activity">
      <div className="points-activity-heading">
        <h3>Recent activity</h3>
        {activity.length > previewCount && (
          <button type="button" className="points-more" aria-expanded={expanded} aria-controls="points-entries"
            onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Show less' : 'Show more'}
            <ManagerIcon name="chevron-down" size={15} />
          </button>
        )}
      </div>
      <ul id="points-entries">
        {entries.map(entry => (
          <li key={entry.booking_id + '-' + entry.event} data-event={entry.event}>
            <a href={'/history?booking=' + entry.booking_id}>
              <ManagerIcon name={events[entry.event].icon} />
              <span>
                {events[entry.event].label}
                <time dateTime={entry.created_at}>{dateFormat.format(new Date(entry.created_at))}</time>
              </span>
              <strong>{changeFormat.format(entry.points)} {Math.abs(entry.points) === 1 ? 'pt' : 'pts'}</strong>
              <ManagerIcon name="chevron-right" size={16} />
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

function PointsCoins() {
  return (
    <svg className="points-coins" viewBox="0 0 120 96" aria-hidden="true">
      <ellipse cx="60" cy="83" rx="50" ry="6" fill="#103d40" opacity=".55" />
      <g stroke="#79511e" strokeWidth="1.4">
        {[71, 61, 51].map(y => (
          <g key={y} transform={'translate(12 ' + y + ')'}>
            <path d="M0 0v8a27 6 0 0 0 54 0V0" fill="#eaa948" />
            <path d="M7 4v7m5-6v7m5-6v7" stroke="#ffd989" strokeWidth="3" />
            <ellipse cx="27" rx="27" ry="6.5" fill="#ffe398" />
          </g>
        ))}
        <g transform="rotate(14 78 51)">
          <circle cx="75" cy="54" r="30" fill="#df9436" />
          <circle cx="79" cy="51" r="30" fill="#ffd475" />
          <circle cx="79" cy="51" r="25" fill="#ffe59f" stroke="#d7993b" />
          <path d="M52 51a27 27 0 0 1 27-27" fill="none" stroke="#fff3c9" strokeWidth="3" />
          <image href="/favicon.svg" x="61" y="33" width="36" height="36" />
        </g>
      </g>
      <path fill="#fff3c9" d="M36 10q1 12 11 13-10 1-11 13-1-12-11-13 10-1 11-13ZM103 5q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Z" />
      <g fill="#9cdad4">
        <circle cx="13" cy="36" r="2.5" />
        <circle cx="60" cy="12" r="2" />
        <circle cx="110" cy="74" r="2" />
      </g>
    </svg>
  )
}

function Balance({ wallet }) {
  return (
    <div className="points-balance">
      <div className="points-value">
        <div><strong>{wallet.balance.toLocaleString()}</strong> {wallet.balance === 1 ? 'pt' : 'pts'}</div>
        <p><b>{money.format(wallet.discount_value)}</b> available at checkout</p>
      </div>
      <PointsCoins />
    </div>
  )
}

function PointsGuide({ wallet }) {
  const progress = (wallet?.balance ?? 0) % 100
  const remaining = 100 - progress

  return (
    <details className="points-guide" onToggle={event => {
      if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' })
    }}>
      <summary>How points work <ManagerIcon name="chevron-down" size={18} /></summary>
      <p>When you pay for the whole order by card, each completed cycle earns <strong>10 points per $1.</strong></p>
      <p><strong>Each point saves 1¢.</strong> Select <strong>Use Tumble Points</strong> at checkout. There’s no minimum.</p>
      {wallet && (
        <div className="points-goal">
          <div className="points-progress" role="progressbar" aria-label="Progress toward the next dollar"
            aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: progress + '%' }} />
          </div>
          {remaining} more {remaining === 1 ? 'point' : 'points'} to reach {money.format((wallet.balance + remaining) / 100)} in savings
        </div>
      )}
    </details>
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

  // The native close event can arrive after the next click on the points button.
  // Update the trigger and the dialog together, including on Escape.
  function dismiss(event) {
    event.preventDefault()
    dialog.current.close()
    onClose()
  }

  return (
    <dialog ref={dialog} className="points-dialog" aria-labelledby="points-title" onCancel={dismiss}
      onClick={event => {
        if (event.target === event.currentTarget) dismiss(event)
      }}>
      <div className="points-content">
        <header className="points-header">
          <h2 id="points-title"><ManagerIcon name="gift" size={19} /> Tumble Points</h2>
          <button type="button" className="points-close" aria-label="Close Tumble Points" ref={closeButton}
            onClick={dismiss}>
            <ManagerIcon name="close" size={18} />
          </button>
        </header>
        {wallet && <Balance wallet={wallet} />}

        {!wallet && !error && <p className="points-loading" role="status">Loading Tumble Points…</p>}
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
        {wallet && <RecentActivity activity={wallet.activity} />}
        <PointsGuide wallet={wallet} />
      </div>
    </dialog>
  )
}
