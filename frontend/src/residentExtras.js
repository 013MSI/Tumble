// API helpers for resident notifications (#65) and the waitlist (#64).
// Self-contained so it doesn't touch api.js. Same request conventions: same-origin
// in dev via the Vite proxy, cookies included, JSON in and out.

const API_URL = import.meta.env?.VITE_API_URL || ''

async function request(path, { method = 'GET', body } = {}) {
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server. Is the backend running?')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed')
    error.status = response.status
    error.code = data.code
    throw error
  }
  return data
}

// Notifications
export function getNotifications() {
  return request('/api/resident/notifications')
}
export function markAllNotificationsRead() {
  return request('/api/resident/notifications/read', { method: 'POST' })
}
export function markNotificationRead(id) {
  return request(`/api/resident/notifications/${id}/read`, { method: 'POST' })
}

// Waitlist
export function getWaitlist(machineId, date) {
  const query = machineId ? '?' + new URLSearchParams({ machine_id: machineId, date }) : ''
  return request('/api/resident/waitlist' + query)
}
export function joinWaitlist(machineId, date) {
  return request('/api/resident/waitlist', { method: 'POST', body: { machine_id: machineId, date } })
}
export function leaveWaitlist(id) {
  return request(`/api/resident/waitlist/${id}/leave`, { method: 'POST' })
}
export function skipWaitlistOffer(id, offerId) {
  return request(`/api/resident/waitlist/${id}/skip`, { method: 'POST', body: { offer_id: offerId } })
}
