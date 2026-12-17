import { useState } from 'react'
import { setBuildingMachineHours } from './api'
import { DEFAULT_CLOSE_HOUR, DEFAULT_OPEN_HOUR, hoursLabel } from './bookingTimes'
import HoursFields from './HoursFields'
import { hoursProblem, outsideHoursNote } from './managerData'
import ManagerModal, { ModalHeading } from './ManagerModal'

function sharedHours(machines) {
  const [first] = machines
  const same = first && machines.every(row => row.open_hour === first.open_hour && row.close_hour === first.close_hour)
  return same ? [first.open_hour, first.close_hour] : [DEFAULT_OPEN_HOUR, DEFAULT_CLOSE_HOUR]
}

export default function BuildingHours({ buildingId, building, machines, onClose, onSaved }) {
  const [initialOpen, initialClose] = sharedHours(machines)
  const [openHour, setOpenHour] = useState(initialOpen)
  const [closeHour, setCloseHour] = useState(initialClose)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const longest = Math.max(1, ...machines.map(row => row.duration_min))
  const problem = hoursProblem(openHour, closeHour, longest)
  const mixed = machines.some(row => row.open_hour !== initialOpen || row.close_hour !== initialClose)

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await setBuildingMachineHours(buildingId, openHour, closeHour)
      const count = result.machines_updated
      onSaved(`Booking hours set to ${hoursLabel(result)} for ${count} ${count === 1 ? 'machine' : 'machines'}.`
        + outsideHoursNote(result.bookings_outside_hours))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <ManagerModal className="inventory-editor" titleId="building-hours-title" busy={busy} onClose={onClose}>
      <ModalHeading titleId="building-hours-title" subtitle={building} busy={busy} onClose={onClose}>
        Booking hours
      </ModalHeading>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <p className="inventory-hours-intro">
            Set the same hours for all {machines.length} {machines.length === 1 ? 'machine' : 'machines'}.
            {mixed && ' Some machines have their own hours now; this replaces them.'} To change one machine,
            open it and edit its hours.
          </p>
          <HoursFields idPrefix="building-hours" open={openHour} close={closeHour}
            onOpen={setOpenHour} onClose={setCloseHour} problem={problem}
            hint="Existing bookings stay booked. New bookings must finish by closing." />
          {error && <p role="alert">{error}</p>}
          <div className="manager-form-actions">
            <button type="submit" className="manager-primary-button" disabled={Boolean(problem)}>
              {busy ? 'Saving…' : 'Apply to all machines'}
            </button>
            <button type="button" className="manager-secondary-button" onClick={onClose}>Cancel</button>
          </div>
        </fieldset>
      </form>
    </ManagerModal>
  )
}
