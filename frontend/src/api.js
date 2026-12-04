const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000'
const USER_KEY = 'tumble.user'

async function postJson(path, body, fallbackError) {
  let response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server. Is the backend running?')
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || fallbackError)
  }
  return data
}

export async function getBuildings() {
  let response
  try {
    response = await fetch(`${API_URL}/api/buildings`)
  } catch {
    throw new Error('Could not reach the server. Is the backend running?')
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data.error || 'Failed to load buildings')
  }

  return data.buildings
}

export async function signup(details) {
  const data = await postJson('/api/auth/signup', details, 'Could not create account')
  return data.user
}

export async function login(email, password) {
  const data = await postJson('/api/auth/login', { email, password }, 'Could not log in')
  return data.user
}

export function saveUser(user) {
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function getCurrentUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY))
  } catch {
    return null
  }
}

export function homePathFor(user) {
  return user.role === 'manager' ? '/manager/machines' : '/machines'
}

export async function getMachines() {
  const response = await fetch(`${API_URL}/api/machines`)
  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.error || 'Failed to load machines')
  }

  return data.machines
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