import { useEffect, useState } from 'react'
import { hoursLabel } from './bookingTimes'
import BuildingHours from './BuildingHours'
import { notifyBookingUpdate } from './bookingUpdates'
import { money } from './cart'
import MachineCard from './MachineCard'
import MachineEditor from './MachineEditor'
import MachineIcon from './MachineIcon'
import { machineName, machineSchedule, machineStatuses, offlineStatuses } from './managerData'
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

function InventoryCard({ machine, onOpen }) {
  const scheduleId = 'machine-schedule-' + machine.machine_id
  return (
    <MachineCard machine={machine} statusLabel={machineStatuses[machine.status]} className="inventory-card">
      <div className="machine-card-bottom">
        <p className="machine-openings" id={scheduleId}>{machineSchedule(machine)}</p>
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
                <span className="inventory-schedule" id={id + '-schedule'}>
                  {machineSchedule(machine)}
                  <span className="inventory-hours">{hoursLabel(machine)}</span>
                </span>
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

function MachineInventory({ buildingId, building, view, onViewChange }) {
  const { machines, error, refresh } = useManagerMachines()
  const [filter, setFilter] = useState(() => {
    const status = new URLSearchParams(window.location.search).get('status')
    return status === 'offline' || Object.hasOwn(filters, status) ? status : 'all'
  })
  const [selection, setSelection] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('add') === '1' ? 'add' : params.get('machine')
  })
  const [editingHours, setEditingHours] = useState(false)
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

  function savedHours(message) {
    setEditingHours(false)
    setNotice(message)
    refresh()
    notifyBookingUpdate()
  }

  function saved(message) {
    if (adding) setFilter('all')
    setSelection(null)
    setNotice(message)
    notifyBookingUpdate()
  }

  return (
    <ManagerLayout section="Machines" actions={
      <>
        <button type="button" className="manager-secondary-button inventory-add" aria-haspopup="dialog"
          disabled={!machines?.length} onClick={() => setEditingHours(true)}>
          <ManagerIcon name="clock" size={18} /> Booking hours
        </button>
        <button type="button" className="manager-primary-button inventory-add" aria-haspopup="dialog"
          disabled={!machines} onClick={() => setSelection('add')}>
          <ManagerIcon name="plus" size={18} /> Add machine
        </button>
      </>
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
            {editingHours && machines.length > 0 && (
              <BuildingHours buildingId={buildingId} building={building} machines={machines}
                onClose={() => setEditingHours(false)} onSaved={savedHours} />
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

  return <MachineInventory key={user.building_id} buildingId={user.building_id} building={user.building_name}
    view={view} onViewChange={changeView} />
}
