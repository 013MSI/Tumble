
import { useEffect, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import { getBuildings } from './api'
import { useUser } from './UserContext'

function Buildings() {
  const { user } = useUser()
  const [buildings, setBuildings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let cancelled = false

    getBuildings()
      .then((allBuildings) => {
        if (cancelled) return

        // Only show buildings associated with this manager.
        // Multiple-building support will be added in Issue #46.
        const registered = allBuildings.filter(
          (building) =>
            String(building.building_id) ===
            String(user.building_id)
        )

        setBuildings(registered)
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
  }, [user.building_id])


function startEdit(building) {
  const parts = building.address.split(',').map((part) => part.trim())

  const fields = building.previewFields || {
    address: parts.length === 3 ? parts[0] : building.address,
    city: parts.length === 3 ? parts[1] : '',
    state: parts.length === 3 ? parts[2] : '',
    postalCode: '',
  }

  setEditing({
    building_id: building.building_id,
    name: building.name,
    ...fields,
  })

  setNotice('')
}

function saveEdit(event) {
  event.preventDefault()

  const previewFields = {
    address: editing.address.trim(),
    city: editing.city.trim(),
    state: editing.state.trim(),
    postalCode: editing.postalCode.trim(),
  }

  const formattedAddress = [
    previewFields.address,
    previewFields.city,
    [previewFields.state, previewFields.postalCode]
      .filter(Boolean)
      .join(' '),
  ].filter(Boolean).join(', ')

  setBuildings((current) =>
    current.map((building) =>
      building.building_id === editing.building_id
        ? {
            ...building,
            name: editing.name.trim(),
            address: formattedAddress,
            previewFields,
          }
        : building
    )
  )

  setEditing(null)
  setNotice('Changes applied to this preview only.')
}

function removeBuilding(building) {
  const confirmed = window.confirm(
    `Remove ${building.name} from this preview? This will not delete it from the database.`
  )

  if (!confirmed) return

  setBuildings((current) =>
    current.filter(
      (item) => item.building_id !== building.building_id
    )
  )

  setEditing(null)
  setNotice('Building removed from this preview only.')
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

    {/* Display a message after editing or removing a building */}
     {notice && (
        <p className="manager-preview-note" role="status">
           {notice}
      </p>
       )}

{buildings.map((building) => (
  <article
    className="manager-building-card"
    key={building.building_id}
  >

    <div className="manager-building-summary">
        <div className="manager-building-info">
        <h2>{building.name}</h2>
        <p>{building.address}</p>
     </div>

    <div className="manager-building-actions">
        <button
        type="button"
        className="manager-building-edit"
        onClick={() => startEdit(building)}
        >
        Edit
        </button>

        <button
        type="button"
        className="manager-building-remove"
        onClick={() => removeBuilding(building)}
     >
          Remove
        </button>
    </div>
    </div>



  </article>
))}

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

      <p>
        Preview only. Changes are not saved to the database.
      </p>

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


        <div className="manager-form-actions">
          <button
            type="submit"
            className="manager-primary-button"
          >
            Save changes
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
