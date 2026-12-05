import { createContext, useContext } from 'react'

// Holds { user, setUser } for the logged-in account. App provides it.
export const UserContext = createContext({ user: null, setUser: () => {} })

export function useUser() {
  return useContext(UserContext)
}
