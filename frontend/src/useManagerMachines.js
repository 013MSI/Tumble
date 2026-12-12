import { getMachines } from './api'
import { useLiveData } from './useLiveData'
import { useUser } from './UserContext'

export function useManagerMachines() {
  const { user } = useUser()
  const { data: machines, error, refresh } = useLiveData(getMachines, user.building_id)
  return { machines, error, refresh }
}
