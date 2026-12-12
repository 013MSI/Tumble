import { useState } from 'react'
import { scheduleMaintenance, postAnnouncement } from './api'
import { notifyBookingUpdate } from './bookingUpdates'

export default function MaintenancePanel({ machines, refresh }) {
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event, maintenance) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setNotice('')
    try {
      if (maintenance) {
        const start = new Date(data.get('start'))
        const end = new Date(data.get('end'))
        if (!(start > new Date() && end > start)) throw new Error('Choose a future start and a later end.')
        if (!window.confirm('Cancel overlapping reservations and refund affected residents?')) return
        const result = await scheduleMaintenance(data.get('machine'), start.toISOString().replace('.000Z', 'Z'), end.toISOString().replace('.000Z', 'Z'))
        setNotice(`${result.cancelled_count} reservations cancelled; $${result.refund_total} refunded.`)
      } else {
        await postAnnouncement(data.get('message'))
        setNotice('Announcement posted.')
      }
      form.reset()
      refresh()
      notifyBookingUpdate()
    } catch (error) {
      setNotice(error.message)
    } finally {
      setBusy(false)
    }
  }
  return <details className="inventory-notice" style={{display: 'block'}}>
    <summary>Maintenance windows and announcements</summary>
    <form onSubmit={event => submit(event, true)}>
      <fieldset disabled={busy}>
        <label>Machine <select name="machine" required>{machines.map(machine => <option key={machine.machine_id} value={machine.machine_id}>{machine.type} {machine.machine_id}</option>)}</select></label>
        <label>Start (local time) <input name="start" type="datetime-local" required /></label>
        <label>End (local time) <input name="end" type="datetime-local" required /></label>
        <button className="manager-primary-button" disabled={!machines.length}>Schedule maintenance</button>
      </fieldset>
    </form>
    <form onSubmit={event => submit(event, false)}>
      <fieldset disabled={busy}>
        <label>Building announcement <textarea name="message" required maxLength={500} /></label>
        <button className="manager-primary-button">Post announcement</button>
      </fieldset>
    </form>
    {notice && <p role="status">{notice}</p>}
  </details>
}
