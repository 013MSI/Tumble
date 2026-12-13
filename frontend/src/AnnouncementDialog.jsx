import { useImperativeHandle, useRef, useState } from 'react'
import { postAnnouncement } from './api'
import ManagerIcon from './ManagerIcon'
import './ManagerPlaces.css'

const LIMIT = 500

export default function AnnouncementDialog({ ref, buildingId, building }) {
  const dialogRef = useRef(null)
  const messageRef = useRef(null)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // Count Unicode characters as the server does, including emoji.
  const count = Array.from(message).length
  const tooLong = count > LIMIT
  const canSend = !sending && !tooLong && Boolean(message.trim())

  useImperativeHandle(ref, () => ({
    open() {
      setNotice('')
      setError('')
      setMessage('')
      dialogRef.current.showModal()
      messageRef.current.focus()
    },
  }), [])

  async function send(event) {
    event.preventDefault()
    if (!canSend) return
    const dialog = dialogRef.current
    setSending(true)
    setError('')
    try {
      const { recipient_count: recipients } = await postAnnouncement(buildingId, message.trim())
      setNotice(recipients === 0
        ? 'No residents are registered at ' + building + ' yet.'
        : `Announcement sent to ${recipients} ${recipients === 1 ? 'resident' : 'residents'} at ${building}.`)
      dialog.close()
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      {notice && (
        <div className="announcement-result">
          <p role="status">{notice}</p>
          <button type="button" className="property-close" aria-label="Dismiss" onClick={() => setNotice('')}>
            <ManagerIcon name="close" size={18} />
          </button>
        </div>
      )}
      <dialog ref={dialogRef} className="property-dialog announcement-dialog" aria-labelledby="announce-title"
        aria-describedby="announce-audience" onCancel={event => { if (sending) event.preventDefault() }}>
        <header>
          <h2 id="announce-title">Building announcement</h2>
          <button type="button" className="property-close" aria-label="Close" disabled={sending}
            onClick={() => dialogRef.current.close()}>
            <ManagerIcon name="close" size={20} />
          </button>
        </header>
        <form className="property-form" onSubmit={send}>
          <p id="announce-audience">To residents of <strong>{building}</strong></p>
          <div className="announcement-field">
            <textarea ref={messageRef} aria-label="Message" aria-describedby="announce-count" required rows={4}
              placeholder="Write your announcement…" value={message} disabled={sending}
              aria-invalid={tooLong} onChange={event => { setMessage(event.target.value); setError('') }} />
            <span id="announce-count">{tooLong && 'Message too long · '}{count} / {LIMIT}</span>
          </div>
          {error && <p role="alert" className="manager-form-message">{error}</p>}
          <div className="manager-form-actions">
            <button type="button" className="manager-secondary-button" disabled={sending}
              onClick={() => dialogRef.current.close()}>Cancel</button>
            <button type="submit" className="manager-primary-button" disabled={!canSend}>
              {sending ? 'Sending…' : 'Send announcement'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
