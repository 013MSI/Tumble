import { useEffect, useRef, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { useUser } from './UserContext'
import { getMachines } from './api'
import { subscribeToBookingUpdates } from './bookingUpdates'

const scheduleDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

function catalogMachine(machine) {
  const type = machine.type === 'washer' ? 'Washer' : 'Dryer'
  return {
    id: machine.machine_id,
    name: type + ' ' + machine.machine_id,
    type,
    price: Number(machine.cost),
    cycleLength: machine.duration_min,
    status: {
      available: 'Available',
      in_use: 'In use',
      out_of_order: 'Unavailable',
    }[machine.status],
    activeUntil: machine.active_booking_until,
    nextBooking: machine.next_booking_at,
    reservationCount: machine.reservation_count,
  }
}

function MachineInventory({ buildingName }) {
  const [catalog, setCatalog] = useState(null)
  const [previewChanges, setPreviewChanges] = useState(() => new Map())
  const [editor, setEditor] = useState(null)
  const [notice, setNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const [requestVersion, setRequestVersion] = useState(0)
  const nextPreviewId = useRef(0)

  useEffect(() => {
    let active = true
    let request = 0

    async function refresh() {
      const id = ++request
      try {
        const data = await getMachines()
        if (active && id === request) {
          setCatalog(data.map(catalogMachine))
          setLoadError('')
        }
      } catch (error) {
        if (!active || id !== request) return
        if (error.status === 401 || error.status === 403) setCatalog(null)
        setLoadError(error.message)
      }
    }

    void refresh()
    const unsubscribe = subscribeToBookingUpdates(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [requestVersion])

  // Keep the preview editor's local changes while reservation data refreshes.
  const machines = catalog ? [
    ...catalog.flatMap((machine) => {
      const change = previewChanges.get(machine.id)
      return change === null ? [] : [{ ...machine, ...change }]
    }),
    ...[...previewChanges].flatMap(([id, change]) =>
      typeof id === 'string' && change ? [{ id, ...change }] : []
    ),
  ] : []
  const reservationCount = machines.reduce((sum, machine) => sum + (machine.reservationCount ?? 0), 0)

  const availableCount = machines.filter(
    (machine) => machine.status === 'Available'
  ).length

  const inUseCount = machines.filter(
    (machine) => machine.status === 'In use'
  ).length

  const unavailableCount = machines.filter(
  (machine) =>
    machine.status === 'Maintenance' ||
    machine.status === 'Unavailable'
  ).length

  const washerCount = machines.filter(
    (machine) => machine.type === 'Washer'
  ).length

  const dryerCount = machines.filter(
    (machine) => machine.type === 'Dryer'
  ).length

  function openAddMachine() {
    setEditor({
      id: null,
      name: '',
      type: 'Washer',
      price: '3.00',
      cycleLength: '45',
      status: 'Available',
    })
  }

  function openEditMachine(machine) {
    setEditor({
      ...machine,
      price: machine.price.toFixed(2),
      cycleLength: String(machine.cycleLength),
    })
  }

  function saveMachine(event) {
    event.preventDefault()

    const updatedMachine = {
      name: editor.name.trim(),
      type: editor.type,
      price: Number(editor.price),
      cycleLength: Number(editor.cycleLength),
      status: editor.status,
    }

    if (!updatedMachine.name) return

    const id = editor.id ?? 'preview-' + ++nextPreviewId.current
    setPreviewChanges((current) => new Map(current).set(id, updatedMachine))

    setNotice('Machine updated in this frontend preview only.')
    setEditor(null)
  }

  function removeMachine(machine) {
    const confirmed = window.confirm(
      `Remove ${machine.name} from this preview?`
    )

    if (!confirmed) return

    setPreviewChanges((current) => new Map(current).set(machine.id, null))

    setNotice('Machine removed from the frontend preview only.')
  }

  return (
    <ManagerLayout section="Machines">
      <div className="manager-machines-heading">
        <section className="manager-page-heading">
          <h1>Manage machines</h1>
          <p>{buildingName}</p>
          {!catalog && !loadError && <p role="status">Loading machines…</p>}
        </section>

        <button
          type="button"
          className="manager-primary-button manager-add-machine"
          onClick={openAddMachine}
          disabled={!catalog}
        >
          + Add machine
        </button>
      </div>

      {loadError && (
        <div className="manager-machine-notice">
          <p role="alert">{loadError}</p>
          <button
            type="button"
            className="manager-secondary-button"
            onClick={() => setRequestVersion((version) => version + 1)}
          >
            Refresh machines
          </button>
        </div>
      )}

      <section
        className="manager-machine-summary"
        aria-label="Machine summary"
      >
        <div className="manager-summary-total">
          <h2>{machines.length} machines</h2>
          <p>
            {washerCount} washers · {dryerCount} dryers
          </p>
          <p>{reservationCount} scheduled {reservationCount === 1 ? 'reservation' : 'reservations'}</p>
        </div>

        <div className="manager-summary-available">
          <strong>{availableCount} available</strong>
        </div>

        <div className="manager-summary-in-use">
          <strong>{inUseCount} in use</strong>
        </div>
        <div className="manager-summary-in-use">
          <strong>{unavailableCount} unavailable</strong>
        </div>
      </section>

      <div className="manager-machine-table-scroll">
        <table className="manager-machine-table">
          <thead>
            <tr>
              <th scope="col">Machine</th>
              <th scope="col">Type</th>
              <th scope="col">Price</th>
              <th scope="col">Cycle length</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>

          <tbody>
            {machines.map((machine) => (
              <tr key={machine.id}>
                <td className="manager-machine-name">
                  {machine.name}
                </td>

                <td>{machine.type}</td>

                <td>${machine.price.toFixed(2)}</td>

                <td>{machine.cycleLength} min</td>

                <td className="manager-machine-status">
                  <div>{machine.status}</div>
                  {machine.reservationCount > 0 && (
                    <div>
                      {machine.reservationCount} scheduled {machine.reservationCount === 1 ? 'reservation' : 'reservations'}
                    </div>
                  )}
                  {machine.activeUntil && (
                    <div>Reserved until {scheduleDate.format(new Date(machine.activeUntil))}</div>
                  )}
                  {machine.nextBooking && (
                    <div>Next: {scheduleDate.format(new Date(machine.nextBooking))}</div>
                  )}
                </td>

                <td>
                  <div className="manager-machine-actions">
                    <button
                      type="button"
                      onClick={() => openEditMachine(machine)}
                    >
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => removeMachine(machine)}
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {notice && (
        <p className="manager-machine-notice" role="status">
          {notice}
        </p>
      )}

      {editor && (
        <div className="manager-machine-overlay">
          <section
            className="manager-machine-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="machine-editor-title"
          >
            <div className="manager-dialog-heading">
              <h2 id="machine-editor-title">
                {editor.id === null ? 'Add machine' : 'Edit machine'}
              </h2>

              <button
                type="button"
                className="manager-dialog-close"
                onClick={() => setEditor(null)}
                aria-label="Close dialog"
              >
                ×
              </button>
            </div>

            <p>
              Changes in this preview are not saved to the database.
            </p>

            <form
              className="manager-machine-editor"
              onSubmit={saveMachine}
            >
              <div className="manager-field">
                <label htmlFor="machine-name">Machine name</label>
                <input
                  id="machine-name"
                  type="text"
                  value={editor.name}
                  placeholder="Washer 03"
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      name: event.target.value,
                    })
                  }
                  required
                />
              </div>

              <div className="manager-field">
                <label htmlFor="machine-type">Type</label>
                <select
                  id="machine-type"
                  value={editor.type}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      type: event.target.value,
                    })
                  }
                >
                  <option value="Washer">Washer</option>
                  <option value="Dryer">Dryer</option>
                </select>
              </div>

              <div className="manager-form-row">
                <div className="manager-field">
                  <label htmlFor="machine-price">Price ($)</label>
                  <input
                    id="machine-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={editor.price}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        price: event.target.value,
                      })
                    }
                    required
                  />
                </div>

                <div className="manager-field">
                  <label htmlFor="machine-cycle">
                    Cycle length (min)
                  </label>
                  <input
                    id="machine-cycle"
                    type="number"
                    min="1"
                    step="1"
                    value={editor.cycleLength}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        cycleLength: event.target.value,
                      })
                    }
                    required
                  />
                </div>
              </div>

              <div className="manager-field">
                <label htmlFor="machine-status">Status</label>
                <select
                    id="machine-status"
                    value={editor.status}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        status: event.target.value,
                    })
                    }
                >
                    <option value="Available">Available</option>
                    <option value="In use">In use</option>
                    <option value="Maintenance">Maintenance</option>
                    <option value="Unavailable">Unavailable</option>
                </select>
              </div>

              <div className="manager-form-actions">
                <button
                  type="submit"
                  className="manager-primary-button"
                >
                  Save machine
                </button>

                <button
                  type="button"
                  className="manager-secondary-button"
                  onClick={() => setEditor(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </ManagerLayout>
  )
}

function ManageMachines() {
  const { user } = useUser()
  return <MachineInventory key={user?.building_id} buildingName={user?.building_name} />
}

export default ManageMachines
