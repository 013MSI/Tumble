import { useId, useLayoutEffect, useRef } from 'react'
import { buildingFormat, dateLabelInstant } from './buildingTime'
import { activityByDay, pointsProgress } from './pointsDisplay'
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

function PointsSection({ className, label, icon, children }) {
  function reveal(event) {
    const section = event.currentTarget
    if (!section.open) return
    // Keep the balance in view when the first transaction already fits.
    const first = section.querySelector('li') ?? section
    if (first.getBoundingClientRect().bottom > section.closest('dialog').getBoundingClientRect().bottom) {
      section.scrollIntoView({ block: 'start' })
    }
  }

  return (
    <details className={className} onToggle={reveal}>
      <summary>
        <ManagerIcon name={icon} size={17} />
        {label}
        <ManagerIcon name="chevron-down" size={16} />
      </summary>
      {children}
    </details>
  )
}

function RecentActivity({ activity }) {
  return (
    <PointsSection className="points-activity" label="Recent activity" icon="history">
      {activity.length === 0 && (
        <p>Pay for your entire order by card to earn points when your first cycle finishes.</p>
      )}
      {activityByDay(activity).map(([day, entries]) => (
        <div key={day}>
          <time dateTime={day}>{dateFormat.format(dateLabelInstant(day))}</time>
          <ul>
            {entries.map(entry => (
              <li key={entry.booking_id + '-' + entry.event} data-event={entry.event}>
                <a href={'/history?booking=' + entry.booking_id}>
                  <ManagerIcon name={events[entry.event].icon} />
                  <span>{events[entry.event].label}</span>
                  <strong>{changeFormat.format(entry.points)} {Math.abs(entry.points) === 1 ? 'pt' : 'pts'}</strong>
                  <ManagerIcon name="chevron-right" size={14} />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </PointsSection>
  )
}

function Balance({ wallet }) {
  const gradientId = useId()
  const balance = wallet.balance
  const amount = balance.toLocaleString()
  const { remaining, goal, percent } = pointsProgress(balance)
  const target = money.format(goal / 100)
  const unit = balance === 1 ? 'point' : 'points'
  // Round caps add about 2% of the circumference and can close a small gap.
  const cap = percent > 97 || percent < 3 ? 'butt' : 'round'

  return (
    <div className="points-balance">
      <div className="points-dial" role="progressbar" aria-label="Tumble Points balance"
        aria-valuemin={0} aria-valuenow={balance} aria-valuemax={goal}
        aria-valuetext={amount + ' of ' + goal.toLocaleString() + ' points toward ' + target}>
        <svg viewBox="0 0 120 120" className="points-ring" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#10665f" />
              <stop offset="1" stopColor="#2bb995" />
            </linearGradient>
          </defs>
          <circle cx="60" cy="60" r="54" fill="none" stroke="#c6e5dc" strokeWidth="7" />
          {balance > 0 && (
            <circle className="points-fill" cx="60" cy="60" r="54" fill="none" pathLength="100"
              stroke={'url(#' + gradientId + ')'} strokeWidth="7" strokeLinecap={cap}
              strokeDasharray="100" strokeDashoffset={100 - percent} transform="rotate(-90 60 60)" />
          )}
        </svg>
        <div className="points-value">
          <strong style={{ '--digits': amount.length }}>{amount}</strong>
          {unit}
        </div>
        <svg className="points-twinkles" viewBox="0 0 196 80" aria-hidden="true">
          <path d="M21 10Q22 20 31 21Q22 22 21 32Q20 22 11 21Q20 20 21 10ZM173 47Q174 55 181 56Q174 57 173 65Q172 57 165 56Q172 55 173 47Z" />
          <path opacity=".57" d="M9 32q0 5 5 5-5 0-5 6 0-6-5-6 5 0 5-5Zm176 4q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Z" />
        </svg>
      </div>
      <p className="points-worth"><strong>{money.format(wallet.discount_value)}</strong> available at checkout</p>
      <p className="points-target">{remaining} more {remaining === 1 ? 'point' : 'points'} to reach {target}</p>
    </div>
  )
}

function PointsGuide() {
  return (
    <PointsSection className="points-guide" label="How points work" icon="info">
      <p>Pay for the whole order by card to earn <strong>10 points per $1</strong> as each cycle finishes.</p>
      <p><strong>Each point saves 1¢.</strong> Select <strong>Use Tumble Points</strong> at checkout. There’s no minimum.</p>
    </PointsSection>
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
          <h2 id="points-title"><ManagerIcon name="gift" size={17} /> Tumble Points</h2>
          <button type="button" className="points-close" aria-label="Close Tumble Points" ref={closeButton}
            onClick={dismiss}>
            <ManagerIcon name="close" size={17} />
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
        <PointsGuide />
      </div>
    </dialog>
  )
}
