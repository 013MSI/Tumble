// Resident notifications (#65) and the waitlist (#64). Kept apart from api.js so
// waitlistState.test.js can load it in plain Node.
import { request } from './http.js'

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
