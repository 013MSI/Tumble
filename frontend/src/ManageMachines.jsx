import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { addMachine, deleteMachine, updateMachine } from './api'
import { notifyBookingUpdate } from './bookingUpdates'
import { money } from './cart'
import MachineCard from './MachineCard'
import MachineIcon from './MachineIcon'
import { machineName, machineStatuses, offlineStatuses, reservationTime } from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerLayout from './ManagerLayout'
import { useManagerMachines } from './useManagerMachines'
import { useUser } from './UserContext'
import './ManageMachines.css'

const filters = { all: 'All', ...machineStatuses }
const views = { cards: 'Cards', list: 'List' }

function savedView(key) {
  try {
    return window.localStorage.getItem(key) === 'list' ? 'list' : 'cards'
  } catch {
    return 'cards'
  }
}

function matches(filter, status) {
  if (filter === 'offline') return offlineStatuses.includes(status)
  return filter === 'all' || filter === status
}

function schedule(machine) {
  if (machine.status === 'maintenance') return 'Offline for repairs'
  if (machine.status === 'out_of_order') return 'Out of service'
  if (machine.active_booking_until) return 'Until ' + reservationTime(machine.active_booking_until)
  if (machine.next_booking_at) return 'Next at ' + reservationTime(machine.next_booking_at)
  return 'No bookings'
}

function InventoryCard({ machine, onOpen }) {
  const scheduleId = 'machine-schedule-' + machine.machine_id
  return (
    <MachineCard machine={machine} statusLabel={machineStatuses[machine.status]} className="inventory-card">
      <div className="machine-card-bottom">
        <p className="machine-openings" id={scheduleId}>{schedule(machine)}</p>
        <button type="button" className="machine-book primary" onClick={onOpen} aria-haspopup="dialog"
          aria-label={'Manage ' + machineName(machine)} aria-describedby={scheduleId}>
          Manage <span aria-hidden="true">→</span>
        </button>
      </div>
    </MachineCard>
  )
}

function InventoryList({ machines, onOpen }) {
  return (
    <div className="inventory-list">
      <div className="inventory-columns" aria-hidden="true">
        <span>Machine</span>
        <span>Status</span>
        <span>Price per cycle</span>
        <span>Cycle length</span>
        <span>Schedule</span>
      </div>
      <ul aria-label="Machines">
        {machines.map(machine => {
          const name = machineName(machine)
          const id = 'machine-' + machine.machine_id
          return (
            <li key={machine.machine_id}>
              <button type="button" className="inventory-row" aria-haspopup="dialog"
                aria-label={'Manage ' + name} aria-describedby={`${id}-status ${id}-specs ${id}-schedule`}
                onClick={() => onOpen(String(machine.machine_id))}>
                <MachineIcon type={machine.type} />
                <strong>{name}</strong>
                <span className="machine-status" id={id + '-status'} data-status={machine.status}>
                  {machineStatuses[machine.status]}
                </span>
                <span className="inventory-specs" id={id + '-specs'}>
                  <span>{money.format(machine.cost)}</span>
                  <span>{machine.duration_min} min</span>
                </span>
                <span className="inventory-schedule" id={id + '-schedule'}>{schedule(machine)}</span>
                <span className="inventory-manage"><span>Manage</span><ManagerIcon name="chevron-right" size={16} /></span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function InventoryToolbar({ machines, filter, setFilter, view, onViewChange, count }) {
  return (
    <div className="inventory-toolbar">
      <div className="machine-filters inventory-filters" role="group" aria-label="Filter machines by status">
        {Object.entries(filters).map(([status, label]) => {
          const pressed = filter === status || (filter === 'offline' && offlineStatuses.includes(status))
          return (
            <button type="button" key={status} data-machine-status={status} onClick={() => setFilter(status)}
              className={pressed ? 'selected' : ''} aria-pressed={pressed}>
              {label} {machines.filter(row => matches(status, row.status)).length}
            </button>
          )
        })}
      </div>
      <span className="machine-result-count" role="status">{count} {count === 1 ? 'machine' : 'machines'}</span>
      <div className="machine-filters inventory-view" role="group" aria-label="Machine view">
        {Object.entries(views).map(([value, label]) => (
          <button type="button" key={value} className={view === value ? 'selected' : ''}
            aria-pressed={view === value} onClick={() => onViewChange(value)}>
            <ManagerIcon name={value} size={17} /> {label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Modal({ className, titleId, descriptionId, busy, onClose, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog className={className} ref={ref} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) onClose()
      }}>
      {children}
    </dialog>
  )
}

function Confirmation({ machine, review, busy, onBack, onConfirm }) {
  const { remove, count, active } = review
  const action = remove ? 'Remove machine' : count ? 'Cancel and refund' : 'Confirm change'
  const name = machineName(machine)
  return (
    <Modal className="inventory-confirm" titleId="confirm-title" descriptionId="confirm-details"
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
    </Modal>
  )
}

function savedMessage(machine) {
  const name = machineName(machine)
  if (!machine.outage) return name + ' saved.'
  const { cancelled_count: count, refund_total: total, released_holds: holds } = machine.outage
  const state = machine.status === 'maintenance' ? 'under maintenance' : 'unavailable'
  const released = holds ? ` ${holds} cart ${holds === 1 ? 'hold' : 'holds'} released.` : ''
  return `${name} is now ${state}. ${count} ${count === 1 ? 'booking' : 'bookings'} cancelled. ${money.format(total)} refunded.${released}`
}

function MachineEditor({ machine, building, onClose, onSaved, refresh }) {
  // Keep unsaved edits separate from polling. Only submit fields the manager changed.
  const [original] = useState(machine)
  const [type, setType] = useState(original?.type ?? 'washer')
  const [price, setPrice] = useState(original?.cost ?? '3.00')
  const [cycle, setCycle] = useState(original?.duration_min ?? 45)
  const [status, setStatus] = useState(original?.service_status ?? 'available')
  const [review, setReview] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const changes = {}
  if (type !== original?.type) changes.type = type
  if (!original || Number(price) !== Number(original.cost)) changes.cost = Number(price).toFixed(2)
  if (Number(cycle) !== original?.duration_min) changes.duration_min = Number(cycle)
  if (status !== original?.service_status) changes.status = status
  const takingOffline = machine && offlineStatuses.includes(changes.status)

  function submit(event) {
    event.preventDefault()
    if (takingOffline) {
      // Freeze the count shown in this review so the server can detect new bookings.
      setReview({ count: machine.reservation_count, active: Boolean(machine.active_booking_until) })
    } else {
      void save()
    }
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      if (review?.remove) {
        await deleteMachine(machine.machine_id)
        onSaved(machineName(machine) + ' removed.')
      } else if (machine) {
        const updated = await updateMachine(machine.machine_id, takingOffline
          ? { ...changes, expected_reservation_count: review.count }
          : changes)
        onSaved(savedMessage(updated))
      } else {
        const added = await addMachine(changes)
        onSaved(machineName(added) + ' added.')
      }
    } catch (err) {
      setReview(null)
      if (err.code === 'outage_changed') refresh()
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <Modal className="inventory-editor" titleId="machine-editor-title" busy={busy} onClose={onClose}>
      <div className="inventory-heading">
        <div>
          <h2 id="machine-editor-title">{machine ? 'Edit ' + machineName(machine) : 'Add machine'}</h2>
          <p>{building}</p>
        </div>
        <button type="button" className="inventory-close" aria-label="Close dialog" onClick={onClose} disabled={busy}>
          <ManagerIcon name="close" size={20} />
        </button>
      </div>

      {machine && (
        <div className="inventory-preview">
          <MachineIcon type={machine.type} />
          <div>
            <span className="machine-status" data-status={machine.status}>{machineStatuses[machine.status]}</span>
            <p>{schedule(machine)}</p>
            {machine.reservation_count > 0 && (
              <p>{machine.reservation_count} {machine.reservation_count === 1 ? 'booking' : 'bookings'} total</p>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="manager-field">
            <label htmlFor="machine-type">Type</label>
            <select id="machine-type" value={type} onChange={event => setType(event.target.value)}>
              <option value="washer">Washer</option>
              <option value="dryer">Dryer</option>
            </select>
          </div>
          <div className="manager-form-row">
            <div className="manager-field">
              <label htmlFor="machine-price">Price ($)</label>
              <input id="machine-price" type="number" required min="0" max="9999.99" step="0.01"
                value={price} onChange={event => setPrice(event.target.value)} />
            </div>
            <div className="manager-field">
              <label htmlFor="machine-cycle">Cycle length (min)</label>
              <input id="machine-cycle" type="number" required min="1" max="240" step="1"
                value={cycle} onChange={event => setCycle(event.target.value)} />
            </div>
          </div>
          <div className="manager-field">
            <label htmlFor="machine-status">Service status</label>
            <select id="machine-status" value={status} aria-describedby="service-hint"
              onChange={event => setStatus(event.target.value)}>
              {['available', ...offlineStatuses].map(value => (
                <option key={value} value={value}>{machineStatuses[value]}</option>
              ))}
            </select>
            <p id="service-hint" data-warning={Boolean(takingOffline)}>
              {takingOffline ? 'Taking this machine offline cancels its bookings and refunds residents in full.'
                : status === 'available' ? 'This machine shows as In use automatically during a booking.'
                  : 'Residents can’t book this machine until you set it to Available.'}
            </p>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="manager-form-actions">
            <button type="submit" className="manager-primary-button" disabled={!Object.keys(changes).length}>
              {busy ? 'Saving…' : takingOffline ? 'Review change' : 'Save machine'}
            </button>
            <button type="button" className="manager-secondary-button" onClick={onClose}>Cancel</button>
          </div>
          {machine && (
            <button type="button" className="inventory-remove" onClick={() => setReview({ remove: true })}>
              <ManagerIcon name="trash" size={18} /> Remove machine
            </button>
          )}
        </fieldset>
      </form>
      {review && <Confirmation machine={machine} review={review} busy={busy}
        onBack={() => setReview(null)} onConfirm={save} />}
    </Modal>
  )
}

function MachineInventory({ building, view, onViewChange }) {
  const { machines, error, refresh } = useManagerMachines()
  const [filter, setFilter] = useState(() => {
    const status = new URLSearchParams(window.location.search).get('status')
    return status === 'offline' || Object.hasOwn(filters, status) ? status : 'all'
  })
  const [selection, setSelection] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('add') === '1' ? 'add' : params.get('machine')
  })
  const [notice, setNotice] = useState('')
  const adding = selection === 'add'
  const selected = machines?.find(row => String(row.machine_id) === selection)
  const missing = Boolean(machines && selection && !adding && !selected)
  const visible = machines?.filter(row => matches(filter, row.status))

  useEffect(() => {
    const url = new URL(window.location.href)
    url.searchParams.delete('machine')
    url.searchParams.delete('add')
    if (adding) url.searchParams.set('add', '1')
    else if (selection && !missing) url.searchParams.set('machine', selection)
    if (filter === 'all') url.searchParams.delete('status')
    else url.searchParams.set('status', filter)
    window.history.replaceState(window.history.state, '', url)
  }, [adding, selection, missing, filter])

  function saved(message) {
    if (adding) setFilter('all')
    setSelection(null)
    setNotice(message)
    notifyBookingUpdate()
  }

  return (
    <ManagerLayout section="Machines" actions={
      <button type="button" className="manager-primary-button inventory-add" aria-haspopup="dialog"
        disabled={!machines} onClick={() => setSelection('add')}>
        <ManagerIcon name="plus" size={18} /> Add machine
      </button>
    }>
      <div className="inventory">
        {!machines && !error && <p role="status">Loading machines…</p>}
        {error && (
          <div className="inventory-notice">
            <p role="alert">{error.message}</p>
            <button type="button" className="manager-secondary-button" onClick={refresh}>Refresh machines</button>
          </div>
        )}
        {missing && (
          <div className="inventory-notice">
            <p role="alert">This machine isn’t listed in {building}.</p>
            <button type="button" className="inventory-close" aria-label="Dismiss" onClick={() => setSelection(null)}>
              <ManagerIcon name="close" />
            </button>
          </div>
        )}
        {notice && (
          <div className="inventory-notice inventory-success">
            <ManagerIcon name="check" />
            <p role="status">{notice}</p>
            <button type="button" className="inventory-close" aria-label="Dismiss" onClick={() => setNotice('')}>
              <ManagerIcon name="close" />
            </button>
          </div>
        )}
        {machines && (
          <>
            {machines.length > 0 && (
              <InventoryToolbar machines={machines} filter={filter} setFilter={setFilter}
                view={view} onViewChange={onViewChange} count={visible.length} />
            )}
            {visible.length > 0 && view === 'list' && (
              <InventoryList machines={visible} onOpen={setSelection} />
            )}
            {visible.length > 0 && view === 'cards' && (
              <div className="machine-list inventory-grid">
                {visible.map(machine => <InventoryCard key={machine.machine_id} machine={machine}
                  onOpen={() => setSelection(String(machine.machine_id))} />)}
              </div>
            )}
            {!visible.length && (
              <div className="inventory-empty">
                <MachineIcon type="washer" />
                {machines.length ? (
                  <>
                    <h2>No machines match this filter</h2>
                    <button type="button" className="manager-secondary-button" onClick={() => setFilter('all')}>
                      Show all machines
                    </button>
                  </>
                ) : (
                  <>
                    <h2>No machines yet</h2>
                    <p>Add a washer or dryer to {building} to start accepting bookings.</p>
                    <button type="button" className="manager-primary-button" onClick={() => setSelection('add')}>
                      <ManagerIcon name="plus" size={18} /> Add machine
                    </button>
                  </>
                )}
              </div>
            )}
            {(selected || adding) && (
              <MachineEditor key={selection} machine={selected} building={building} refresh={refresh}
                onClose={() => setSelection(null)} onSaved={saved} />
            )}
          </>
        )}
      </div>
    </ManagerLayout>
  )
}

export default function ManageMachines() {
  const { user } = useUser()
  const viewKey = 'tumble-manager-machine-view:' + user.id
  const [view, setView] = useState(() => savedView(viewKey))

  function changeView(next) {
    setView(next)
    try {
      window.localStorage.setItem(viewKey, next)
    } catch {
      // Keep the current choice in memory when browser storage is unavailable.
    }
  }

  return <MachineInventory key={user.building_id} building={user.building_name} view={view} onViewChange={changeView} />
}
