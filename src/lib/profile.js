import { createContext, useContext } from 'react'

// The signed-in user's verified profile, loaded once by <Auth> and shared
// with the rest of the app so pages never render before the role is known.
export const ProfileContext = createContext(null)

export function useProfile() {
  return useContext(ProfileContext)
}
