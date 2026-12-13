
import { notifyBookingUpdate } from './bookingUpdates'

// In development Vite proxies /api to Flask (see vite.config.js), so requests
// stay on the page's own origin. Set VITE_API_URL to call another server.
const API_URL = import.meta.env.VITE_API_URL || ''

async function request(path, { method = 'GET', body, headers, fallbackError = 'Request failed' } = {}) {
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server. Is the backend running?')
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || fallbackError)
    error.status = response.status
    error.code = data.code
    throw error
  }
  return data
}

export async function getBuildings() {
  const data = await request('/api/buildings', { fallbackError: 'Failed to load buildings' })
  return data.buildings
}

export async function signup(details) {
  const data = await request('/api/auth/signup', {
    method: 'POST', body: details, fallbackError: 'Could not create account',
  })
  return data.user
}

export async function login(email, password) {
  const data = await request('/api/auth/login', {
    method: 'POST', body: { email, password }, fallbackError: 'Could not log in',
  })
  return data.user
}

export async function logout() {
  await request('/api/auth/logout', { method: 'POST', fallbackError: 'Could not log out' })
}

// The logged-in user, or null when nobody is logged in.
export async function getMe() {
  try {
    const data = await request('/api/auth/me')
    return data.user
  } catch (error) {
    if (error.status === 401) return null
    throw error
  }
}

export async function updateMe(changes) {
  const data = await request('/api/auth/me', {
    method: 'PATCH', body: changes, fallbackError: 'Could not save your changes',
  })
  return data.user
}

export function homePathFor(user) {
  if (user.role === 'developer') return '/dev'
  return user.role === 'manager' ? '/manager/overview' : '/machines'
}

export function settingsPathFor(user) {
  return user.role === 'manager' ? '/manager/settings' : '/settings'
}

export function getMachineCatalog(starts = [], dryerStarts = [], buildingId) {
  const query = new URLSearchParams()
  if (buildingId != null) query.set('building_id', buildingId)
  for (const start of starts) query.append('start_at', start)
  for (const start of dryerStarts) query.append('dryer_start_at', start)
  const path = query.size ? '/api/machines?' + query : '/api/machines'
  return request(path, { fallbackError: 'Failed to load machines' })
}

export async function getMachines(buildingId) {
  const { machines } = await getMachineCatalog([], [], buildingId)
  return machines
}

// Bind saved-card requests to the resident who opened this page in case the
// session changes in another tab. Only simulated card labels are persisted.
export async function getSavedCards({ residentId }) {
  const data = await request('/api/resident/cards', {
    headers: { 'X-Resident-ID': String(residentId) },
    fallbackError: 'Could not load saved cards.',
  })
  return data.cards
}

export async function saveCard(residentId, cardId, { brand, last_four, nickname }) {
  const path = cardId ? '/api/resident/cards/' + cardId : '/api/resident/cards'
  const data = await request(path, {
    method: cardId ? 'PUT' : 'POST',
    headers: { 'X-Resident-ID': String(residentId) },
    body: { brand, last_four, nickname },
    fallbackError: 'Could not save this card.',
  })
  return data.card
}

export function removeCard(residentId, cardId) {
  return request('/api/resident/cards/' + cardId, {
    method: 'DELETE',
    headers: { 'X-Resident-ID': String(residentId) },
    fallbackError: 'Could not remove this card.',
  })
}

export async function submitCheckout(details, residentId) {
  const receipt = await request('/api/checkout', {
    method: 'POST',
    body: details,
    headers: { 'X-Checkout-Resident-ID': String(residentId) },
    fallbackError: 'Could not complete checkout',
  })
  if (receipt.bookings?.length) notifyBookingUpdate()
  return receipt
}

// Dates are YYYY-MM-DD (UTC). buildingId 'all' covers every building the manager runs.
export function getManagerReport({ startDate, endDate, buildingId = 'all' } = {}) {
  const query = new URLSearchParams({ building_id: String(buildingId) })
  if (startDate) query.set('start_date', startDate)
  if (endDate) query.set('end_date', endDate)
  return request('/api/manager/reports?' + query, { fallbackError: 'Could not load the report' })
}

function periodParams({ startDate, endDate }) {
  return new URLSearchParams({ start_date: startDate, end_date: endDate })
}

export function getDeveloperOverview(period) {
  return request('/api/developer/overview?' + periodParams(period), {
    fallbackError: 'Could not load the dashboard',
  })
}

export function getDeveloperBuilding({ id, ...period }) {
  return request(`/api/developer/buildings/${encodeURIComponent(id)}?` + periodParams(period), {
    fallbackError: 'Could not load this building',
  })
}

export async function getSlotAvailability({ machineId, dryerId, starts, cartId }) {
  const query = new URLSearchParams({ machine_id: String(machineId) })
  if (dryerId != null) query.set('dryer_id', String(dryerId))
  if (cartId) query.set('cart_id', cartId)
  for (const start of starts) query.append('start_at', start)

  const data = await request('/api/resident/availability?' + query, {
    fallbackError: 'Could not check time-slot availability',
  })
  return data.slots
}

// The booking assistant proposes open times; it never books. previousIntent is the
// last answer's intent, so follow-ups like "what about a dryer?" keep the rest.
export function askAssistant({ message, previousIntent, cartId }) {
  return request('/api/resident/assistant', {
    method: 'POST',
    body: { message, previous_intent: previousIntent ?? null, cart_id: cartId ?? null },
    fallbackError: 'The assistant could not answer. Try again.',
  })
}

export function getTumblePoints() {
  return request('/api/resident/points', { fallbackError: 'Could not load Tumble Points' })
}

export function getCart(cartId) {
  return request('/api/resident/cart/' + encodeURIComponent(cartId), {
    fallbackError: 'Unable to refresh your cart.',
  })
}

function cartSelection(items) {
  return items.map(({ machine_id, start_at }) => ({ machine_id, start_at }))
}

export function updateCart(userId, cartId, items, expiresAt, previous) {
  return request('/api/resident/cart/' + encodeURIComponent(cartId), {
    method: 'PUT',
    headers: { 'X-Checkout-Resident-ID': String(userId) },
    body: {
      items: cartSelection(items),
      expected_items: cartSelection(previous),
      expires_at: expiresAt,
    },
    fallbackError: 'Unable to hold these times.',
  })
}

// `item` is the cart line to release, or null to release the whole cart.
export function removeFromCart(userId, cartId, item, previous) {
  const suffix = item == null ? ''
    : '/' + encodeURIComponent(item.machine_id) + '?start_at=' + encodeURIComponent(item.start_at)
  return request('/api/resident/cart/' + encodeURIComponent(cartId) + suffix, {
    method: 'DELETE',
    headers: { 'X-Checkout-Resident-ID': String(userId) },
    body: previous ? { expected_items: cartSelection(previous.items), expires_at: previous.expires_at } : undefined,
    fallbackError: 'Unable to release these times.',
  })
}

export function getResidentHistory() {
  return request('/api/resident/history', { fallbackError: 'Could not load your history' })
}


// scope 'checkout' cancels every machine still booked in the checkout;
// 'booking' cancels just this one.
export function getCancellationQuote(bookingId, scope = 'checkout') {
  return request(
    `/api/resident/bookings/${bookingId}/cancellation-quote?scope=${scope}`,
    {
      fallbackError: 'Could not calculate refund',
    }
  )
}

export function cancelResidentBooking(
  bookingId,
  expectedRefundTotal,
  expectedBookingIds,
  expectedPointsRefundTotal,
  scope = 'checkout'
) {
  return request(
    `/api/resident/bookings/${bookingId}/cancel`,
    {
      method: 'POST',
      body: expectedRefundTotal === undefined
        ? { scope }
        : {
          scope,
          expected_refund_total: expectedRefundTotal,
          expected_booking_ids: expectedBookingIds,
          expected_points_refund_total: expectedPointsRefundTotal,
        },
      fallbackError: 'Could not cancel your booking',
    }
  )
}

export async function getMachine(machineId) {
  const machines = await getMachines()

  const machine = machines.find(
    (item) => String(item.machine_id) === String(machineId)
  )

  if (!machine) {
    throw new Error('Machine not found')
  }

  if (machine.status !== 'available') {
    throw new Error('Machine is not available')
  }

  return machine
}

export async function getManagerBuildings() {
  const data = await request('/api/manager/buildings', {
    fallbackError: 'Failed to load your buildings',
  })
  return data.buildings
}

export async function registerBuilding(details) {
  return request('/api/manager/buildings', {
    method: 'POST',
    body: details,
    fallbackError: 'Could not register building',
  })
}

export async function switchBuilding(buildingId) {
  return request(`/api/manager/buildings/${buildingId}`, {
    method: 'PATCH',
    fallbackError: 'Could not switch building',
  })
}

export async function removeBuilding(buildingId) {
  return request(`/api/manager/buildings/${buildingId}`, {
    method: 'DELETE',
    fallbackError: 'Could not remove building',
  })
}

export async function updateBuildingDetails(buildingId, details) {
  return request(`/api/manager/buildings/${buildingId}`, {
    method: 'PUT',
    body: details,
    fallbackError: 'Could not save the building',
  })
}

// details: { type: 'washer' | 'dryer', cost: '2.50', duration_min: 35, status: 'available' | 'maintenance' | 'out_of_order',
//   open_hour: 7, close_hour: 22 } (hours are optional and default to 7 AM to 10 PM)
export async function addMachine(details) {
  return request('/api/manager/machines', {
    method: 'POST',
    body: details,
    fallbackError: 'Could not add the machine',
  })
}

export async function updateMachine(machineId, changes) {
  return request(`/api/manager/machines/${machineId}`, {
    method: 'PATCH',
    body: changes,
    fallbackError: 'Could not save the machine',
  })
}

// Gives every machine in the building the same booking hours (whole hours, close 1-24).
export async function setBuildingMachineHours(buildingId, openHour, closeHour) {
  return request(`/api/manager/buildings/${buildingId}/machine-hours`, {
    method: 'PUT',
    body: { open_hour: openHour, close_hour: closeHour },
    fallbackError: 'Could not save the booking hours',
  })
}

export async function deleteMachine(machineId) {
  return request(`/api/manager/machines/${machineId}`, {
    method: 'DELETE',
    fallbackError: 'Could not remove the machine',
  })
}

// The resident's active and recently finished bookings plus recent outage cancellations.
export async function getCurrentBookings() {
  return request('/api/resident/bookings/current', {
    fallbackError: 'Unable to load your bookings.',
  })
}

export async function checkInBooking(bookingId) {
  const data = await request(`/api/resident/bookings/${bookingId}/check-in`, {
    method: 'POST',
    fallbackError: 'Could not check in',
  })
  return data.booking
}

export function postAnnouncement(buildingId, message) {
  return request('/api/manager/announcements', {
    method: 'POST',
    body: { building_id: buildingId, message },
    fallbackError: 'Could not send the announcement.',
  })
}
