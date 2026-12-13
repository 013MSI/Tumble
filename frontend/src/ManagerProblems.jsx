import { useEffect, useRef, useState } from 'react'
import { getProblemReports, resolveProblemReport, updateMachine } from './api'
import { notifyBookingUpdate } from './bookingUpdates'
import { buildingFormat } from './buildingTime'
import MachineConfirmation from './MachineConfirmation'
import MachineIcon from './MachineIcon'
import { machineName, machineSavedMessage, machineStatuses, offlineStatuses } from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerLayout from './ManagerLayout'
import { problemCategories } from './problemReports'
import { useLiveData } from './useLiveData'
import './ManagerProblems.css'

const when = buildingFormat({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// Reports name the machine's type machine_type; the shared machine UI calls it type.
function reportMachine(report) {
  return { machine_id: report.machine_id, type: report.machine_type }
}

function Report({ report, busy, onResolve, onTakeOffline }) {
  const name = machineName(reportMachine(report))
  const offline = offlineStatuses.includes(report.machine_status)
  return (
    <li className="problem-card" id={'report-' + report.report_id} tabIndex={-1}>
      <MachineIcon type={report.machine_type} />
      <div className="problem-copy">
        <h3>{name}: {problemCategories[report.category]}</h3>
        <p className="problem-meta">
          {report.building_name} · {report.resident_name} ·{' '}
          <time dateTime={report.created_at}>{when.format(new Date(report.created_at))}</time>
        </p>
        {report.description && <p className="problem-description">{report.description}</p>}
        {report.resolved_at ? (
          <p className="problem-meta">
            Resolved <time dateTime={report.resolved_at}>{when.format(new Date(report.resolved_at))}</time>
          </p>
        ) : offline && (
          <p className="problem-meta">
            {name} is marked {machineStatuses[report.machine_status].toLowerCase()}. Once it’s fixed, set it
            to Available in Machines and resolve this report.
          </p>
        )}
      </div>
      {!report.resolved_at && (
        <div className="problem-actions">
          <button type="button" className="manager-primary-button" disabled={busy} onClick={() => onResolve(report)}
            aria-label={`Resolve ${problemCategories[report.category]} on ${name}`}>Resolve</button>
          {!offline && (
            <button type="button" className="manager-secondary-button" disabled={busy} aria-haspopup="dialog"
              aria-label={`Mark ${name} out of order`} onClick={() => onTakeOffline(report)}>
              Mark out of order
            </button>
          )}
        </div>
      )}
    </li>
  )
}

export default function ManagerProblems() {
  const { data, error, refresh } = useLiveData(getProblemReports, null)
  const [busy, setBusy] = useState(false)
  // Freeze the booking count shown for review so the server can detect new bookings.
  const [review, setReview] = useState(null)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const noticeLine = useRef(null)
  const reports = data ?? []
  const open = reports.filter(report => !report.resolved_at)
  const resolved = reports.filter(report => report.resolved_at)

  // The reports can arrive after the browser has followed a bell link.
  const loaded = Boolean(data)
  useEffect(() => {
    if (!loaded || !/^#report-[1-9]\d*$/.test(window.location.hash)) return
    const card = document.getElementById(window.location.hash.slice(1))
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'center' })
  }, [loaded])

  // The button that was pressed is gone, so move focus to the result.
  useEffect(() => {
    if (notice) noticeLine.current?.focus()
  }, [notice])

  async function run(action) {
    setBusy(true)
    setNotice('')
    setFailure('')
    try {
      setNotice(await action())
    } catch (err) {
      setFailure(err.message)
    } finally {
      setReview(null)
      setBusy(false)
      refresh()
    }
  }

  function resolve(report) {
    void run(async () => {
      await resolveProblemReport(report.report_id)
      return `${machineName(reportMachine(report))} report resolved.`
    })
  }

  function takeOffline() {
    void run(async () => {
      const updated = await updateMachine(review.machine.machine_id, {
        status: 'out_of_order', expected_reservation_count: review.count,
      })
      notifyBookingUpdate()
      return machineSavedMessage(updated)
    })
  }

  return (
    <ManagerLayout section="Problems">
      {notice && (
        <p className="problem-notice" role="status" ref={noticeLine} tabIndex={-1}>{notice}</p>
      )}
      {failure && <p className="problem-notice error" role="alert">{failure}</p>}
      {error && (
        <div className="problem-notice error">
          <p role="alert">{error.message}</p>
          <button type="button" className="manager-secondary-button" onClick={refresh}>Try again</button>
        </div>
      )}
      {!data && !error && <p role="status">Loading reports…</p>}
      {data && (open.length ? (
        <section aria-labelledby="open-reports">
          <h2 className="problem-heading" id="open-reports">Open ({open.length})</h2>
          <ul className="problem-list">
            {open.map(report => (
              <Report key={report.report_id} report={report} busy={busy} onResolve={resolve}
                onTakeOffline={() => setReview({
                  machine: reportMachine(report), count: report.reservation_count, active: report.in_use,
                })} />
            ))}
          </ul>
        </section>
      ) : (
        <div className="problem-empty">
          <ManagerIcon name="check" size={28} />
          <h2>No open problems</h2>
          <p>When a resident reports a machine, it shows up here and in your notifications.</p>
        </div>
      ))}
      {resolved.length > 0 && (
        <details className="problem-resolved">
          <summary>Resolved in the last 30 days ({resolved.length})</summary>
          <ul className="problem-list">
            {resolved.map(report => <Report key={report.report_id} report={report} />)}
          </ul>
        </details>
      )}
      {review && <MachineConfirmation machine={review.machine} review={review} busy={busy}
        onBack={() => setReview(null)} onConfirm={takeOffline} />}
    </ManagerLayout>
  )
}
