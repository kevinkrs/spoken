import { createContext, useContext } from 'react'
import type { User } from '../backend/types'

export type AuthContextValue = {
  user: User | null
  isLoading: boolean
  signInWithEmailPassword: (email: string, password: string) => Promise<void>
  signUpWithEmailPassword: (email: string, password: string) => Promise<{ confirmEmail: boolean }>
  signInWithGoogle?: () => Promise<void>
  signInDemo?: () => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
