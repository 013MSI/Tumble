import { useEffect, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { useUser } from './UserContext'
import { addMachine, deleteMachine, getMachines, updateMachine } from './api'
import { notifyBookingUpdate, subscribeToBookingUpdates } from './bookingUpdates'
import { formatCents, splitMachinePrice } from './pricing'

const scheduleDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

// Live statuses from the API. "In use" comes from bookings; the rest are set here.
const statusLabels = {
  available: 'Available',
  in_use: 'In use',
  maintenance: 'Maintenance',
  out_of_order: 'Unavailable',
}

const serviceStatusOptions = [
  ['available', 'Available'],
  ['maintenance', 'Maintenance'],
  ['out_of_order', 'Unavailable'],
]

function catalogMachine(machine) {
  const type = machine.type === 'washer' ? 'Washer' : 'Dryer'
  return {
    id: machine.machine_id,
    name: type + ' ' + machine.machine_id,
    type: machine.type,
    typeLabel: type,
    price: Number(machine.cost),
    cycleLength: machine.duration_min,
    status: machine.status,
    serviceStatus: machine.service_status ?? machine.status,
    activeUntil: machine.active_booking_until,
    nextBooking: machine.next_booking_at,
    reservationCount: machine.reservation_count,
  }
}

function MachineInventory({ buildingName }) {
  const [catalog, setCatalog] = useState(null)
  const [editor, setEditor] = useState(null)
  const [editorError, setEditorError] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [requestVersion, setRequestVersion] = useState(0)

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

  const machines = catalog ?? []
  const reservationCount = machines.reduce((sum, machine) => sum + (machine.reservationCount ?? 0), 0)
  const availableCount = machines.filter((machine) => machine.status === 'available').length
  const inUseCount = machines.filter((machine) => machine.status === 'in_use').length
  const unavailableCount = machines.filter(
    (machine) => machine.status === 'maintenance' || machine.status === 'out_of_order'
  ).length
  const washerCount = machines.filter((machine) => machine.type === 'washer').length
  const dryerCount = machines.filter((machine) => machine.type === 'dryer').length
  const priceBreakdown = editor ? splitMachinePrice(editor.price) : null

  function openEditor(values) {
    setEditor(values)
    setEditorError('')
  }

  function openAddMachine() {
    openEditor({
      id: null,
      type: 'washer',
      price: '3.50',
      priceTouched: false,
      cycleLength: '45',
      status: 'available',
    })
  }

  function openEditMachine(machine) {
    openEditor({
      id: machine.id,
      name: machine.name,
      type: machine.type,
      price: machine.price.toFixed(2),
      cycleLength: String(machine.cycleLength),
      status: machine.serviceStatus,
    })
  }

  function machineChanged(message) {
    setNotice(message)
    setActionError('')
    setRequestVersion((version) => version + 1)
    // Residents' open machine pages refresh too.
    notifyBookingUpdate()
  }

  async function saveMachine(event) {
    event.preventDefault()
    const details = {
      type: editor.type,
      cost: editor.price.trim(),
      duration_min: Number(editor.cycleLength),
      status: editor.status,
    }

    setSaving(true)
    setEditorError('')
    try {
      if (editor.id === null) {
        const added = await addMachine(details)
        machineChanged(`${added.type === 'washer' ? 'Washer' : 'Dryer'} ${added.machine_id} added.`)
      } else {
        await updateMachine(editor.id, details)
        machineChanged(`${editor.name} saved.`)
      }
      setEditor(null)
    } catch (error) {
      setEditorError(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function removeMachine(machine) {
    if (!window.confirm(`Remove ${machine.name}? This can't be undone.`)) return

    setNotice('')
    setActionError('')
    try {
      await deleteMachine(machine.id)
      machineChanged(`${machine.name} removed.`)
    } catch (error) {
      setActionError(error.message)
    }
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

                <td>{machine.typeLabel}</td>

                <td>${machine.price.toFixed(2)}</td>

                <td>{machine.cycleLength} min</td>

                <td className="manager-machine-status">
                  <div>{statusLabels[machine.status]}</div>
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
      {actionError && (
        <p className="manager-machine-notice" role="alert">
          {actionError}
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
                {editor.id === null ? 'Add machine' : 'Edit ' + editor.name}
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

            <form
              className="manager-machine-editor"
              onSubmit={saveMachine}
            >
              <div className="manager-field">
                <label htmlFor="machine-type">Type</label>
                <select
                  id="machine-type"
                  value={editor.type}
                  onChange={(event) => {
                    const nextType = event.target.value
                    setEditor((current) => ({
                      ...current,
                      type: nextType,
                      // Update a new machine's default unless the manager changed it.
                      price: current.id === null && !current.priceTouched
                        ? (nextType === 'washer' ? '3.50' : '2.50')
                        : current.price,
                    }))
                  }}
                >
                  <option value="washer">Washer</option>
                  <option value="dryer">Dryer</option>
                </select>
              </div>

              <div className="manager-form-row">
                <div className="manager-field">
                  <label htmlFor="machine-price">Price ($)</label>
                  <input
                    id="machine-price"
                    type="number"
                    min="0"
                    max="9999.99"
                    step="0.01"
                    value={editor.price}
                    onChange={(event) =>
                      setEditor((current) => ({
                        ...current,
                        price: event.target.value,
                        priceTouched: true,
                      }))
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
                    max="240"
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

              {editor && (
                <section className="manager-price-preview" aria-label="Price guidance" aria-live="polite">
                  <div className="manager-price-preview-title">
                    <span>Estimated earnings</span>
                  </div>
                  {priceBreakdown ? (
                    <div className="manager-price-preview-split">
                      <div>
                        <span>Building · 80%</span>
                        <strong>${formatCents(priceBreakdown.buildingCents)}</strong>
                      </div>
                      <div>
                        <span>Tumble · 20%</span>
                        <strong>${formatCents(priceBreakdown.tumbleCents)}</strong>
                      </div>
                    </div>
                  ) : <small>Enter a valid price to preview the split.</small>}
                </section>
              )}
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
                  {serviceStatusOptions.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>

              {editorError && <p role="alert">{editorError}</p>}

              <div className="manager-form-actions">
                <button
                  type="submit"
                  className="manager-primary-button"
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Save machine'}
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
