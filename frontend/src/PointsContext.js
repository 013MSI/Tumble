import { createContext, useContext } from 'react'

export const PointsContext = createContext(null)

export function useWallet() {
  return useContext(PointsContext)
}
