import { useEffect, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { useUser } from './UserContext'
import { getMachines } from './api'

function ManageMachines() {
  const { user } = useUser()
  const [machines, setMachines] = useState([])
  const [editor, setEditor] = useState(null)
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    getMachines()
      .then((data) => {
        if (cancelled) return

        setMachines(data.map((machine) => ({
          id: machine.machine_id,
          name: `${machine.type === 'washer' ? 'Washer' : 'Dryer'} ${machine.machine_id}`,
          type: machine.type === 'washer' ? 'Washer' : 'Dryer',
          price: Number(machine.cost),
          cycleLength: machine.duration_min,
          status: {
            available: 'Available',
            in_use: 'In use',
            out_of_order: 'Unavailable',
          }[machine.status],
        })))
      })
      .catch((error) => {
        if (!cancelled) setNotice(error.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [user?.building_id])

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

    setMachines((current) => {
      if (editor.id === null) {
        const newId = Math.max(0, ...current.map((m) => m.id)) + 1

        return [
          ...current,
          { id: newId, ...updatedMachine },
        ]
      }

      return current.map((machine) =>
        machine.id === editor.id
          ? { ...machine, ...updatedMachine }
          : machine
      )
    })

    setNotice('Machine updated in this frontend preview only.')
    setEditor(null)
  }

  function removeMachine(machine) {
    const confirmed = window.confirm(
      `Remove ${machine.name} from this preview?`
    )

    if (!confirmed) return

    setMachines((current) =>
      current.filter((item) => item.id !== machine.id)
    )

    setNotice('Machine removed from the frontend preview only.')
  }

  return (
    <ManagerLayout section="Machines">
      <div className="manager-machines-heading">
        <section className="manager-page-heading">
          <h1>Manage machines</h1>
          <p>{user?.building_name}</p>
          {loading && <p>Loading machines...</p>}
        </section>

        <button
          type="button"
          className="manager-primary-button manager-add-machine"
          onClick={openAddMachine}
        >
          + Add machine
        </button>
      </div>

      <section
        className="manager-machine-summary"
        aria-label="Machine summary"
      >
        <div className="manager-summary-total">
          <h2>{machines.length} machines</h2>
          <p>
            {washerCount} washers · {dryerCount} dryers
          </p>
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
                  {machine.status}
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

      <p className="manager-machine-note">
        Prices are per cycle. Existing bookings keep the price paid.
      </p>

      {notice && (
        <p className="manager-machine-notice" role="status">
          {notice}
        </p>
      )}

      <p className="manager-machine-count">
        Showing all {machines.length} machines
      </p>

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

export default ManageMachines
