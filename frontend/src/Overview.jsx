import { useMemo, useRef, useState } from 'react'
import { getManagerReport } from './api'
import AnnouncementDialog from './AnnouncementDialog'
import roomArt from './assets/manager-room.png'
import { money } from './cart'
import DailyShareChart from './DailyShareChart'
import MachineIcon from './MachineIcon'
import { machineName, machineStatuses, reportPeriod, reservationTime, roomSummary } from './managerData'
import ManagerIcon from './ManagerIcon'
import ManagerLayout from './ManagerLayout'
import { useLiveData } from './useLiveData'
import { useManagerMachines } from './useManagerMachines'
import { useUser } from './UserContext'
import './Overview.css'

function RoomBanner({ machines }) {
  const { title, shortTitle, detail, action, query } = roomSummary(machines)
  return (
    <section className="room-banner">
      <div>
        <h2>
          <span className="room-title">{title}</span>
          <span className="room-title-short">{shortTitle || title}</span>
        </h2>
        <p>{detail}</p>
        <a className="manager-primary-button" href={'/manager/machines' + query}>{action}</a>
      </div>
      <img src={roomArt} alt="" width="725" height="864" />
    </section>
  )
}

function MachineStatus({ machines }) {
  const total = machines.length
  const groups = Object.entries(machineStatuses).map(([status, label]) => ({
    status, label,
    href: '/manager/machines?status=' + status,
    count: machines.filter(machine => machine.status === status).length,
  })).filter(group => group.count > 0)

  return (
    <section className="overview-card">
      <h2>Machine status</h2>
      <div className="room-status">
        <div className="room-ring">
          <svg aria-hidden="true" viewBox="0 0 100 100">
            {!total && <circle cx="50" cy="50" r="40" />}
            {groups.map(({ status, href, count }, index) => {
              const start = groups.slice(0, index).reduce((sum, group) => sum + group.count, 0)
              const share = count / total * 100
              const gap = count === total ? 0 : Math.min(.45, share / 4)
              return (
                <a key={status} href={href} tabIndex={-1} data-machine-status={status}>
                  <circle cx="50" cy="50" r="40" pathLength="100"
                    transform={`rotate(${start / total * 360 - 90} 50 50)`}
                    strokeDasharray={`${share - gap} 100`} />
                </a>
              )
            })}
          </svg>
          <strong>{total}</strong>
          <span>{total === 1 ? 'machine' : 'machines'}</span>
        </div>
        <div className="room-legend">
          {groups.map(({ status, href, label, count }) => (
            <a key={status} href={href} data-machine-status={status}>
              {label} <strong>{count}</strong>
            </a>
          ))}
          {!total && <p>No machines yet.</p>}
        </div>
      </div>
    </section>
  )
}

function LoadError({ error, refresh }) {
  return (
    <div className="room-error">
      <p role="alert">{error.message}</p>
      <button type="button" className="manager-secondary-button" onClick={refresh}>Try again</button>
    </div>
  )
}

function BuildingShare() {
  const { user } = useUser()
  const [days, setDays] = useState(7)
  const endDate = new Date().toISOString().slice(0, 10)
  const filters = useMemo(() => ({
    buildingId: user.building_id, ...reportPeriod(days, endDate),
  }), [user.building_id, days, endDate])
  const { data: report, error, refresh } = useLiveData(getManagerReport, filters)

  return (
    <section className="overview-card room-share">
      <header>
        <h2>
          <a href={'/manager/reports?days=' + days}>
            Building share <ManagerIcon name="chevron-right" size={17} />
          </a>
        </h2>
        <div className="manager-field">
          <select aria-label="Building share period" value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
        </div>
      </header>
      {error && <LoadError error={error} refresh={refresh} />}
      {!report && !error && <p role="status">Loading building share…</p>}
      {report && (
        <>
          <strong>{money.format(report.totals.building_share)}</strong>
          <DailyShareChart daily={report.daily} compact />
          <small>Payment dates in UTC</small>
        </>
      )}
    </section>
  )
}

function InUse({ machines }) {
  const active = machines.filter(machine => machine.status === 'in_use')
  return (
    <section className="overview-card room-active">
      <header>
        <h2>In use now</h2>
        <a href="/manager/machines">View all machines <ManagerIcon name="arrow-right" size={18} /></a>
      </header>
      {active.length === 0 && <p>No machines are in use right now.</p>}
      {active.map(machine => (
        <div key={machine.machine_id} className="room-reservation">
          <MachineIcon type={machine.type} />
          <strong>{machineName(machine)}</strong>
          <span>Reserved until <time dateTime={machine.active_booking_until}>{reservationTime(machine.active_booking_until)}</time></span>
          <a href={'/manager/machines?machine=' + machine.machine_id} aria-label={'Manage ' + machineName(machine)}>
            Manage <ManagerIcon name="chevron-right" size={16} />
          </a>
        </div>
      ))}
    </section>
  )
}

export default function Overview() {
  const { user } = useUser()
  const announcement = useRef(null)
  const { machines, error, refresh } = useManagerMachines()
  return (
    <ManagerLayout section="Overview" actions={
      <button type="button" className="manager-secondary-button announce-button" aria-haspopup="dialog"
        onClick={() => announcement.current.open()}>
        <ManagerIcon name="megaphone" size={19} /> Announce
      </button>
    }>
      <AnnouncementDialog key={user.building_id} ref={announcement}
        buildingId={user.building_id} building={user.building_name} />
      {error && <LoadError error={error} refresh={refresh} />}
      {machines && <RoomBanner machines={machines} />}
      <div className="overview-grid">
        {machines
          ? <MachineStatus machines={machines} />
          : <section className="overview-card"><h2>Machine status</h2>
              {!error && <p role="status">Loading machines…</p>}
            </section>}
        <BuildingShare />
      </div>
      {machines && machines.length > 0 && <InUse machines={machines} />}
    </ManagerLayout>
  )
}
