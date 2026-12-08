
import { useEffect, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { getManagerBuildings, getMe, removeBuilding, switchBuilding, updateBuildingDetails } from './api'
import { useUser } from './UserContext'

function Buildings() {
  const { user, setUser } = useUser()
  const [buildings, setBuildings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [editError, setEditError] = useState('')

  useEffect(() => {
    let cancelled = false

    getManagerBuildings()
      .then((registered) => {
        if (!cancelled) setBuildings(registered)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Could not load buildings.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])


function startEdit(building) {
  // Addresses are saved as "street, city, state postal code".
  const parts = building.address.split(',').map((part) => part.trim())
  const [, state = '', postalCode = ''] = parts.length === 3
    ? parts[2].match(/^(.*?)\s*(\d{5}(?:-\d{4})?)?$/)
    : []

  setEditing({
    building_id: building.building_id,
    name: building.name,
    address: parts.length === 3 ? parts[0] : building.address,
    city: parts.length === 3 ? parts[1] : '',
    state,
    postalCode,
  })
  setEditError('')
  setNotice('')
}

async function saveEdit(event) {
  event.preventDefault()

  const formattedAddress = [
    editing.address.trim(),
    editing.city.trim(),
    [editing.state.trim(), editing.postalCode.trim()]
      .filter(Boolean)
      .join(' '),
  ].filter(Boolean).join(', ')

  setBusy(true)
  setEditError('')
  try {
    await updateBuildingDetails(editing.building_id, {
      name: editing.name.trim(),
      address: formattedAddress,
    })
    const [registered, account] = await Promise.all([getManagerBuildings(), getMe()])
    setBuildings(registered)
    setUser(account)
    setEditing(null)
    setNotice('Building saved.')
  } catch (error) {
    setEditError(error.message)
  } finally {
    setBusy(false)
  }
}

  async function updateBuilding(building, action, message) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await action(building.building_id)
      const [registered, account] = await Promise.all([getManagerBuildings(), getMe()])
      setBuildings(registered)
      setUser(account)
      setNotice(message)
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy(false)
    }
  }

  function handleRemove(building) {
    if (window.confirm(`Remove ${building.name} from your account?`)) {
      updateBuilding(building, removeBuilding, 'Building removed successfully.')
    }
  }

  return (
    <ManagerLayout section="Buildings">
      <section className="manager-page-heading">
        <h1>Buildings</h1>
      </section>

      <section className="manager-buildings-list">
        {loading && <p>Loading buildings...</p>}

        {error && <p role="alert">{error}</p>}

        {!loading && !error && buildings.length === 0 && (
          <p>No registered buildings found for this account.</p>
        )}
        {notice && (
          <p className="manager-preview-note" role="status">{notice}</p>
        )}

        {buildings.map((building) => {
          const isActive = building.building_id === user.building_id
          return (
            <article className="manager-building-card" key={building.building_id}>
              <div className="manager-building-summary">
                <div className="manager-building-info">
                  <h2>{building.name}{isActive ? ' (Active)' : ''}</h2>
                  <p>{building.address}</p>
                </div>
                <div className="manager-building-actions">
                  <button
                    type="button"
                    className="manager-building-edit"
                    disabled={busy || isActive}
                    onClick={() => updateBuilding(building, switchBuilding, 'Active building updated.')}
                  >
                    {isActive ? 'Active' : 'Select'}
                  </button>
                  <button
                    type="button"
                    className="manager-building-edit"
                    disabled={busy}
                    onClick={() => startEdit(building)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="manager-building-remove"
                    disabled={busy || buildings.length === 1}
                    onClick={() => handleRemove(building)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </section>

{editing && (
  <div className="manager-machine-overlay">
    <section
      className="manager-machine-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="building-editor-title"
    >
      <div className="manager-dialog-heading">
        <h2 id="building-editor-title">
          Edit building
        </h2>

        <button
          type="button"
          className="manager-dialog-close"
          aria-label="Close editor"
          onClick={() => setEditing(null)}
        >
          ×
        </button>
      </div>

      <form
        className="manager-machine-editor"
        onSubmit={saveEdit}
      >
        <div className="manager-field">
          <label htmlFor="edit-building-name">
            Building name
          </label>
          <input
            id="edit-building-name"
            type="text"
            value={editing.name}
            onChange={(event) =>
              setEditing({
                ...editing,
                name: event.target.value,
              })
            }
            required
          />
        </div>

        <div className="manager-field">
          <label htmlFor="edit-building-address">
            Street address
          </label>
          <input
            id="edit-building-address"
            type="text"
            value={editing.address}
            onChange={(event) =>
              setEditing({
                ...editing,
                address: event.target.value,
              })
            }
            required
          />
        </div>


        <div className="manager-form-row">
        <div className="manager-field">
            <label htmlFor="edit-building-city">
              City
         </label>
         <input
           id="edit-building-city"
           type="text"
           value={editing.city}
              placeholder="Portland"
              onChange={(event) =>
                setEditing({
                 ...editing,
                 city: event.target.value,
                })
           }
          />
         </div>

        <div className="manager-field">
          <label htmlFor="edit-building-state">
           State / region
          </label>
          <input
           id="edit-building-state"
              type="text"
              value={editing.state}
              placeholder="Oregon"
             onChange={(event) =>
               setEditing({
                 ...editing,
                state: event.target.value,
               })
           }
           />
        </div>
        </div>

      <div className="manager-field">
      <label htmlFor="edit-building-postal">
         Postal code
          </label>
         <input
       id="edit-building-postal"
        type="text"
           value={editing.postalCode}
            placeholder="97205"
            onChange={(event) =>
             setEditing({
              ...editing,
             postalCode: event.target.value,
             })
           }
           />
         </div>


        {editError && <p role="alert">{editError}</p>}

        <div className="manager-form-actions">
          <button
            type="submit"
            className="manager-primary-button"
            disabled={busy}
          >
            {busy ? 'Saving…' : 'Save changes'}
          </button>

          <button
            type="button"
            className="manager-secondary-button"
            onClick={() => setEditing(null)}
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

export default Buildings
