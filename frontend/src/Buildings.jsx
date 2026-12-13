import { useLayoutEffect, useRef, useState } from 'react'
import ManagerLayout from './ManagerLayout'
import ManagerIcon from './ManagerIcon'
import RegisterBuilding from './RegisterBuilding'
import {
  getMe, registerBuilding, removeBuilding, switchBuilding, updateBuildingDetails,
} from './api'
import { notifyBookingUpdate } from './bookingUpdates'
import { useUser } from './UserContext'
import { useManagerBuildings } from './useManagerBuildings'
import './ManagerPlaces.css'

function BuildingDialog({ mode, building, busy, error, onCancel, onSave }) {
  const dialog = useRef(null)
  const titles = { add: 'Register building', edit: 'Edit building', remove: 'Remove building?' }

  useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="property-dialog"
      aria-labelledby="property-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
    >
      <header>
        <h2 id="property-dialog-title">{titles[mode]}</h2>
        <button type="button" className="property-close" aria-label="Close" disabled={busy} onClick={onCancel}>
          <ManagerIcon name="close" />
        </button>
      </header>
      {mode === 'remove' ? (
        <div className="property-form">
          <p>
            You’ll lose access to <strong>{building.name}</strong>.
            The building, its machines and residents’ bookings will stay in Tumble.
          </p>
          {error && <p className="manager-form-message" role="alert">{error}</p>}
          <div className="manager-form-actions">
            <button type="button" className="manager-secondary-button" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="manager-primary-button property-confirm" disabled={busy} onClick={() => onSave()}>
              {busy ? 'Removing…' : 'Remove building'}
            </button>
          </div>
        </div>
      ) : (
        <RegisterBuilding building={building} busy={busy} error={error} onCancel={onCancel} onSave={onSave} />
      )}
    </dialog>
  )
}

function Buildings() {
  const { user, setUser } = useUser()
  const { buildings, error: listError, refresh } = useManagerBuildings()
  const [dialog, setDialog] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const switching = busy && !dialog

  function showDialog(mode, building) {
    setError('')
    setNotice('')
    setDialog(mode ? { mode, building } : null)
  }

  async function changeBuilding(action, message) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await action()
      try {
        setUser(await getMe())
      } catch {
        // The write already succeeded. Never invite a second registration.
        setError('Refresh this page to see your changes.')
      }
      refresh()
      notifyBookingUpdate()
      setDialog(null)
      setNotice(message)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  function saveDialog(details) {
    const { mode, building } = dialog
    if (mode === 'add') {
      return changeBuilding(() => registerBuilding(details), 'Building registered.')
    }
    if (mode === 'edit') {
      return changeBuilding(() => updateBuildingDetails(building.building_id, details), 'Building saved.')
    }
    return changeBuilding(() => removeBuilding(building.building_id), 'Building removed from your account.')
  }

  return (
    <ManagerLayout
      section="Buildings"
      actions={
        <button type="button" className="manager-primary-button" onClick={() => showDialog('add')} disabled={switching}>
          <ManagerIcon name="plus" size={18} />
          Add building
        </button>
      }
    >
      {!buildings && !listError && <p role="status">Loading buildings…</p>}
      {listError && (
        <div className="manager-form-message" role="alert">
          {listError} <button type="button" className="manager-secondary-button" onClick={refresh}>Try again</button>
        </div>
      )}
      {buildings?.length === 0 && <p>You haven’t registered a building yet.</p>}
      {notice && <p className="manager-form-message" role="status">{notice}</p>}
      {!dialog && error && <p className="manager-form-message" role="alert">{error}</p>}
      <section className="property-grid" aria-label="Your buildings">
        {buildings?.map((building) => {
          const active = building.building_id === user.building_id
          return (
            <article className="property-card" key={building.building_id}>
              <header>
                <span className="icon-tile property-icon">
                  <ManagerIcon name="building" size={26} />
                </span>
                {active && <span className="machine-status" data-status="available">Active</span>}
              </header>
              <h2>{building.name}</h2>
              <p>{building.address}</p>
              <footer>
                {active ? (
                  <a className="property-select" href="/manager/machines">
                    View machines <ManagerIcon name="chevron-right" size={16} />
                  </a>
                ) : (
                  <button
                    type="button"
                    className="property-select"
                    aria-label={`Select ${building.name}`}
                    disabled={switching}
                    onClick={() => changeBuilding(() => switchBuilding(building.building_id), 'Active building updated.')}
                  >
                    Select <ManagerIcon name="chevron-right" size={16} />
                  </button>
                )}
                <button type="button" aria-label={`Edit ${building.name}`} title="Edit building"
                  disabled={switching} onClick={() => showDialog('edit', building)}>
                  <ManagerIcon name="edit" size={18} /> Edit
                </button>
                <button type="button" className="property-remove" aria-label={`Remove ${building.name}`}
                  title={buildings.length === 1 ? 'Keep at least one building' : 'Remove building'}
                  disabled={switching || buildings.length === 1} onClick={() => showDialog('remove', building)}>
                  <ManagerIcon name="trash" size={18} />
                </button>
              </footer>
            </article>
          )
        })}
      </section>
      {dialog && (
        <BuildingDialog
          {...dialog}
          busy={busy}
          error={error}
          onCancel={() => showDialog(null)}
          onSave={saveDialog}
        />
      )}
    </ManagerLayout>
  )
}

export default Buildings
