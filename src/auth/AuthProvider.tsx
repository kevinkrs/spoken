import { type PropsWithChildren, useEffect, useState } from 'react'
import { backend } from '../backend'
import type { User } from '../backend/types'
import { AuthContext, type AuthContextValue } from './useAuth'

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let isMounted = true

    const init = async () => {
      setIsLoading(true)
      const current = await backend.getUser()
      if (!isMounted) return
      setUser(current)
      setIsLoading(false)
    }

    void init()

    const unsubscribe = backend.onAuthStateChange(setUser)

    return () => {
      isMounted = false
      unsubscribe()
    }
  }, [])

  const value: AuthContextValue = {
    user,
    isLoading,
    signInWithEmailPassword: backend.signInWithEmailPassword,
    signUpWithEmailPassword: backend.signUpWithEmailPassword,
    signInWithGoogle: backend.signInWithGoogle,
    signInDemo: backend.signInDemo,
    signOut: backend.signOut,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
