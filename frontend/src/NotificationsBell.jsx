import { useEffect, useRef, useState } from 'react'
import { subscribeToBookingUpdates } from './bookingUpdates'
import { buildingFormat } from './buildingTime'
import ManagerIcon from './ManagerIcon'
import { newestUnreadId, notificationLink } from './notificationLink'
import { useUser } from './UserContext'
import { getNotifications, markAllNotificationsRead } from './residentExtras'
import './residentExtras.css'

const POLL_MS = 20000
const date = buildingFormat({ month: 'short', day: 'numeric' })
const time = buildingFormat({ hour: 'numeric', minute: '2-digit' })
const eventIcons = {
  machine_cancelled: 'wrench', booking_soon: 'calendar', waitlist_offer: 'clock',
  checkin_closing: 'clock', cycle_done: 'check', problem_report: 'alert', problem_resolved: 'check',
}

function NotificationItem({ item, onFollow }) {
  const href = notificationLink(item)
  const announcement = item.kind === 'building_announcement'
  const created = new Date(item.created_at)
  const message = (
    <span>
      {announcement && <strong>Building announcement</strong>}
      {item.body}
      <time dateTime={item.created_at}>{date.format(created)} · {time.format(created)}</time>
    </span>
  )
  return (
    <li className={item.read_at ? 'notif-item' : 'notif-item unread'} data-kind={item.kind}>
      {href ? (
        <a href={href} onClick={onFollow}>
          <ManagerIcon name={eventIcons[item.kind]} size={18} />
          {message}
          <ManagerIcon name="chevron-right" size={16} />
        </a>
      ) : announcement ? (
        <span className="notif-announcement">
          <ManagerIcon name="megaphone" size={18} />
          {message}
        </span>
      ) : message}
    </li>
  )
}

// Residents by default. `load` and `markRead` must be stable functions, since they restart polling.
export default function NotificationsBell({ load: getAlerts = getNotifications, markRead = markAllNotificationsRead }) {
  const { user } = useUser()
  const seenKey = 'tumble-bell:' + (user.role === 'manager' ? 'manager:' : '') + user.id
  const [lastSeen] = useState(() => {
    try {
      return Number(window.sessionStorage.getItem(seenKey)) || 0
    } catch {
      return 0
    }
  })
  const latest = useRef(lastSeen)
  const [ring, setRing] = useState(0)
  const [items, setItems] = useState(null)
  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const ref = useRef(null)
  const button = useRef(null)

  // Poll only while the tab is visible, and refresh at once when the resident
  // returns, opens the bell or changes a booking in any tab. Ignore responses
  // from a previous opening.
  useEffect(() => {
    let active = true
    let loading = false
    async function load() {
      if (loading) return
      loading = true
      try {
        const data = await getAlerts()
        if (!active) return
        const arrival = newestUnreadId(data.notifications)
        if (arrival > latest.current) {
          latest.current = arrival
          try {
            window.sessionStorage.setItem(seenKey, String(arrival))
          } catch {
            // Still skip repeat polls on this page when storage is disabled.
          }
          if (!open && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) setRing(arrival)
        }
        setItems(data.notifications)
        setUnread(data.unread_count)
        setFailed(false)
        if (open && data.unread_count > 0) {
          try {
            await markRead()
            if (active) setUnread(0)
          } catch {
            // Leave the badge in place and retry on the next poll.
          }
        }
      } catch {
        if (active) setFailed(true)
      } finally {
        loading = false
      }
    }
    void load()
    const unsubscribe = subscribeToBookingUpdates(load, POLL_MS)
    return () => {
      active = false
      unsubscribe()
    }
  }, [open, seenKey, getAlerts, markRead])

  useEffect(() => {
    if (!open) return
    function closeOutside(event) {
      if (!ref.current?.contains(event.target)) setOpen(false)
    }
    function escape(event) {
      if (event.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className="notif" ref={ref}>
      <button
        type="button"
        ref={button}
        className="notif-bell"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls={open ? 'notif-panel' : undefined}
        onClick={() => {
          setRing(0)
          setOpen(!open)
        }}
      >
        <svg key={ring} className={ring ? 'bell-arrival' : undefined}
          onAnimationEnd={ring ? () => setRing(0) : undefined}
          width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && <span className="notif-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <section id="notif-panel" className="notif-panel" aria-labelledby="notif-title" tabIndex={0}>
          <h2 id="notif-title" className="notif-head">Notifications</h2>
          {failed ? (
            <p className="notif-empty" role="status">Couldn’t load notifications. Retrying soon.</p>
          ) : !items?.length ? (
            <p className="notif-empty" role="status">{items ? 'You’re all caught up.' : 'Loading notifications…'}</p>
          ) : (
            <ul className="notif-list">
              {items.map((item) => (
                <NotificationItem key={item.notification_id} item={item} onFollow={() => setOpen(false)} />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
