import { useEffect, useRef, useState } from 'react'
import { reportMachineProblem } from './api'
import { machineLabel } from './cart'
import { DESCRIPTION_LIMIT, problemCategories, reportProblem } from './problemReports'
import './ReportProblemDialog.css'

// Mount with a `key` per machine so each report starts empty.
export default function ReportProblemDialog({ machine, onClose }) {
  const dialog = useRef(null)
  const done = useRef(null)
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const count = Array.from(description.trim()).length
  const name = machineLabel(machine)

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
  }, [])

  useEffect(() => {
    if (sent) done.current.focus()
  }, [sent])

  async function send(event) {
    event.preventDefault()
    if (sending) return
    const problem = reportProblem(category, description)
    setError(problem)
    if (problem) return
    setSending(true)
    try {
      await reportMachineProblem(machine.machine_id, category, description.trim())
      setSent(true)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <dialog ref={dialog} className="logout-dialog report-dialog" aria-labelledby="report-title" onClose={onClose}
      onCancel={event => { if (sending) event.preventDefault() }}>
      {sent ? (
        <>
          <h2 id="report-title">Report sent</h2>
          <p role="status">Thanks. Building management can see your report about {name}.</p>
          <div className="logout-actions">
            <button type="button" ref={done} className="manager-primary-button" onClick={() => dialog.current.close()}>
              Done
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={send} aria-busy={sending} noValidate>
          <h2 id="report-title">Report a problem with {name}</h2>
          <div className="form-field">
            <label htmlFor="report-category">What’s wrong?</label>
            <select id="report-category" value={category} disabled={sending} required
              onChange={event => { setCategory(event.target.value); setError('') }}>
              <option value="" disabled>Choose one</option>
              {Object.entries(problemCategories).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="report-description">Description{category !== 'other' && ' (optional)'}</label>
            <textarea id="report-description" rows={4} value={description} disabled={sending}
              placeholder="What happened?" aria-describedby="report-count"
              aria-invalid={count > DESCRIPTION_LIMIT} required={category === 'other'}
              onChange={event => { setDescription(event.target.value); setError('') }} />
            <span id="report-count" className="report-count">{count} / {DESCRIPTION_LIMIT}</span>
          </div>
          {error && <p className="logout-error" role="alert">{error}</p>}
          <div className="logout-actions">
            <button type="button" className="manager-secondary-button" disabled={sending}
              onClick={() => dialog.current.close()}>Cancel</button>
            <button type="submit" className="manager-primary-button" disabled={sending}>
              {sending ? 'Sending…' : 'Send report'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
