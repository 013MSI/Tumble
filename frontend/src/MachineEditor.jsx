import { useState } from 'react'
import { addMachine, deleteMachine, updateMachine } from './api'
import { DEFAULT_CLOSE_HOUR, DEFAULT_OPEN_HOUR } from './bookingTimes'
import HoursFields from './HoursFields'
import MachineConfirmation from './MachineConfirmation'
import MachineIcon from './MachineIcon'
import {
  hoursProblem, machineName, machineSavedMessage, machineSchedule, machineStatuses, offlineStatuses,
} from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerModal, { ModalHeading } from './ManagerModal'
import { formatCents, splitMachinePrice } from './pricing'

export default function MachineEditor({ machine, building, onClose, onSaved, refresh }) {
  // Keep unsaved edits separate from polling. Only submit fields the manager changed.
  const [original] = useState(machine)
  const [type, setType] = useState(original?.type ?? 'washer')
  const [price, setPrice] = useState(original?.cost ?? '3.50')
  const [priceTouched, setPriceTouched] = useState(false)
  const [cycle, setCycle] = useState(original?.duration_min ?? 45)
  const [status, setStatus] = useState(original?.service_status ?? 'available')
  const [openHour, setOpenHour] = useState(original?.open_hour ?? DEFAULT_OPEN_HOUR)
  const [closeHour, setCloseHour] = useState(original?.close_hour ?? DEFAULT_CLOSE_HOUR)
  const [review, setReview] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const changes = {}
  if (type !== original?.type) changes.type = type
  if (!original || Number(price) !== Number(original.cost)) changes.cost = Number(price).toFixed(2)
  if (Number(cycle) !== original?.duration_min) changes.duration_min = Number(cycle)
  if (status !== original?.service_status) changes.status = status
  if (openHour !== original?.open_hour) changes.open_hour = openHour
  if (closeHour !== original?.close_hour) changes.close_hour = closeHour
  const hoursError = hoursProblem(openHour, closeHour, cycle)
  const takingOffline = machine && offlineStatuses.includes(changes.status)
  const priceBreakdown = splitMachinePrice(price)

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
        onSaved(machineSavedMessage(updated))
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
    <ManagerModal className="inventory-editor" titleId="machine-editor-title" busy={busy} onClose={onClose}>
      <ModalHeading titleId="machine-editor-title" subtitle={building} busy={busy} onClose={onClose}>
        {machine ? 'Edit ' + machineName(machine) : 'Add machine'}
      </ModalHeading>

      {machine && (
        <div className="inventory-preview">
          <MachineIcon type={machine.type} />
          <div>
            <span className="machine-status" data-status={machine.status}>{machineStatuses[machine.status]}</span>
            <p>{machineSchedule(machine)}</p>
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
            <select id="machine-type" value={type} onChange={event => {
              const nextType = event.target.value
              setType(nextType)
              if (!original && !priceTouched) setPrice(nextType === 'washer' ? '3.50' : '2.50')
            }}>
              <option value="washer">Washer</option>
              <option value="dryer">Dryer</option>
            </select>
          </div>
          <div className="manager-form-row">
            <div className="manager-field">
              <label htmlFor="machine-price">Price ($)</label>
              <input id="machine-price" type="number" required min="0" max="9999.99" step="0.01"
                value={price} onChange={event => { setPrice(event.target.value); setPriceTouched(true) }} />
            </div>
            <div className="manager-field">
              <label htmlFor="machine-cycle">Cycle length (min)</label>
              <input id="machine-cycle" type="number" required min="1" max="240" step="1"
                value={cycle} onChange={event => setCycle(event.target.value)} />
            </div>
          </div>
          <section className="manager-price-preview" aria-label="Estimated earnings" aria-live="polite">
            <div className="manager-price-preview-title">Estimated earnings per cycle</div>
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
          <HoursFields idPrefix="machine-hours" open={openHour} close={closeHour}
            onOpen={setOpenHour} onClose={setCloseHour} problem={hoursError}
            hint="Residents can book start times on the hour, and each cycle must finish by closing." />
          {error && <p role="alert">{error}</p>}
          <div className="manager-form-actions">
            <button type="submit" className="manager-primary-button"
              disabled={!Object.keys(changes).length || Boolean(hoursError)}>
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
      {review && <MachineConfirmation machine={machine} review={review} busy={busy}
        onBack={() => setReview(null)} onConfirm={save} />}
    </ManagerModal>
  )
}
