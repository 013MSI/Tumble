import { hoursLabel } from './bookingTimes'
import { machineLabel } from './cart'
import MachineIcon from './MachineIcon'

// The room and machine details are the same for both roles. Each page
// supplies its own schedule, action and wording for the service status.
export default function MachineCard({ machine, statusLabel, className = '', children }) {
  const titleId = 'machine-name-' + machine.machine_id
  return (
    <article className={('machine-card ' + className).trim()} aria-labelledby={titleId}>
      <div className="machine-card-top">
        <MachineIcon type={machine.type} />
        <div className="machine-identity">
          <h2 id={titleId}>{machineLabel(machine)}</h2>
          <p>Building {machine.building_id}</p>
        </div>
        <span className="machine-status" data-status={machine.status}>{statusLabel}</span>
      </div>
      <dl className="machine-specs">
        <div><dt>Price per cycle</dt><dd>{'$' + Number(machine.cost).toFixed(2)}</dd></div>
        <div><dt>Cycle length</dt><dd>{machine.duration_min} <span>min</span></dd></div>
      </dl>
      {hoursLabel(machine) && <p className="machine-hours">Booking hours: {hoursLabel(machine)}</p>}
      {children}
    </article>
  )
}
