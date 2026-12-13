import { buildingFormat } from './buildingTime'
import { money } from './cart'
import ManagerIcon from './ManagerIcon'
import './TumblePoints.css'

const dateFormat = buildingFormat({ month: 'short', day: 'numeric', year: 'numeric' })
const changeFormat = new Intl.NumberFormat('en-US', { signDisplay: 'always' })
const names = { earned: 'Completed booking', redeemed: 'Points used', returned: 'Points returned' }

function RecentActivity({ activity }) {
  return (
    <section className="points-activity">
      <h2>Recent activity</h2>
      {activity.length === 0 ? (
        <p>Your points will appear here after your first paid cycle.</p>
      ) : (
        <ul>
          {activity.map(entry => (
            <li key={entry.booking_id + '-' + entry.event}>
              <a href={'/history?booking=' + entry.booking_id}>
                <span>{names[entry.event]}</span>
                <time dateTime={entry.created_at}>{dateFormat.format(new Date(entry.created_at))}</time>
                <strong>{changeFormat.format(entry.points)} pts</strong>
                <ManagerIcon name="chevron-right" size={16} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function TumblePoints({ wallet }) {
  const { balance, discount_value, activity } = wallet
  const progress = balance % 100
  const remaining = 100 - progress

  return (
    <div className="points-wallet">
      <section className="points-balance">
        <h2><ManagerIcon name="gift" /> Tumble Points</h2>
        <div className="points-value">
          <strong>{balance.toLocaleString()}</strong>
          <span>{money.format(discount_value)} value</span>
        </div>
        <div className="points-progress" role="progressbar" aria-label="Progress toward the next dollar"
          aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: progress + '%' }} />
        </div>
        <p>{remaining} {remaining === 1 ? 'point' : 'points'} to your next $1</p>
      </section>

      <section className="points-guide">
        <h2>How it works</h2>
        <p>Earn <strong>10 points per $1</strong> on completed cycles when you pay for the entire order by card.</p>
        <p>Select <strong>Use Tumble Points</strong> at checkout to save $1 for every 100 points.
          You can use fewer than 100 points, too.</p>
      </section>

      <RecentActivity activity={activity} />
    </div>
  )
}
