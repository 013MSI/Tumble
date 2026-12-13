import { useEffect, useRef, useState } from 'react'
import { getNotifications, markAllNotificationsRead } from './residentExtras'
import './residentExtras.css'

// Bell in the resident header (#65). Polls for notifications, shows an unread badge,
// and opens a dropdown of recent alerts. Opening it marks everything read.
const POLL_MS = 20000

const notifyTime = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }

export default function NotificationsBell() {
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const data = await getNotifications()
        if (!active) return
        setItems(data.notifications)
        setUnread(data.unread_count)
      } catch {
        // Ignore transient load errors; the next poll retries.
      }
    }
    void load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  // Close the dropdown when clicking elsewhere.
  useEffect(() => {
    if (!open) return undefined
    function onPointerDown(event) {
      if (ref.current && !ref.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && unread > 0) {
      try {
        await markAllNotificationsRead()
        setUnread(0)
        setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at || 'now' })))
      } catch {
        // Leave them unread; opening again retries.
      }
    }
  }

  return (
    <div className="notif" ref={ref}>
      <button
        type="button"
        className="notif-bell"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={toggle}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && <span className="notif-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="menu">
          <div className="notif-head">Notifications</div>
          {items.length === 0 ? (
            <p className="notif-empty">You’re all caught up.</p>
          ) : (
            <ul className="notif-list">
              {items.map((item) => (
                <li key={item.notification_id} className={item.read_at ? 'notif-item' : 'notif-item unread'}>
                  <span>{item.body}</span>
                  <time>{new Date(item.created_at).toLocaleString('en-US', notifyTime)}</time>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
