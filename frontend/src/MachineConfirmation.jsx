import MachineIcon from './MachineIcon'
import { machineName } from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerModal from './ManagerModal'
import './ManageMachines.css'

// Review before removing a machine or taking it offline.
// review: { remove: true } or { count, active } for the bookings that would be cancelled.
export default function MachineConfirmation({ machine, review, busy, onBack, onConfirm }) {
  const { remove, count, active } = review
  const action = remove ? 'Remove machine' : count ? 'Cancel and refund' : 'Confirm change'
  const name = machineName(machine)
  return (
    <ManagerModal className="inventory-confirm" titleId="confirm-title" descriptionId="confirm-details"
      busy={busy} onClose={onBack}>
      <div className="inventory-confirm-art">
        <MachineIcon type={machine.type} />
        <ManagerIcon name={remove ? 'trash' : 'wrench'} size={18} />
      </div>
      <h2 id="confirm-title">{remove ? 'Remove ' + name + '?' : 'Take ' + name + ' offline?'}</h2>
      <div id="confirm-details">
        {remove ? (
          <p>This permanently removes {name} from this building. Machines with booking history must stay on file.</p>
        ) : (
          <>
            <p>{count > 0 ? (
              <>This will cancel <strong>{count} {count === 1 ? 'booking' : 'bookings'}</strong>
                {active && (count === 1 ? ' (the current cycle)' : ', including the current cycle')}.
                Residents will get a full refund.</>
            ) : 'This machine has no active or upcoming bookings.'}</p>
            <p>Any cart holds will be released. Other machines will stay booked.</p>
          </>
        )}
      </div>
      <div className="manager-form-actions">
        <button type="button" className="manager-secondary-button" disabled={busy} onClick={onBack}>Go back</button>
        <button type="button" className="manager-primary-button" data-remove={remove} disabled={busy} onClick={onConfirm}>
          {busy ? 'Saving…' : action}
        </button>
      </div>
    </ManagerModal>
  )
}
