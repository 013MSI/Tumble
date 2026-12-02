const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000'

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