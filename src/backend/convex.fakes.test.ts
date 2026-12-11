// Fakes for the Convex browser clients, shared by every test that loads ./convex: Bun caches that module
// with whichever mocks were registered first, so all test files must register the same ones.
import { mock } from 'bun:test'

type Snapshot = { isLoading: boolean; token: string | null }
type Call = (name: string, args: unknown, token?: string) => Promise<unknown>

/** An access token like Convex Auth's: `sub` is the session id, `exp` defaults to an hour from now. */
export const jwt = (session: string, expiresInSeconds = 3600) =>
  `h.${btoa(JSON.stringify({ sub: session, exp: Math.floor(Date.now() / 1000) + expiresInSeconds }))}.s`

export const fake = {
  snapshot: { isLoading: true, token: null } as Snapshot,
  listeners: [] as (() => void)[],
  /** HTTP queries, with the `token` they were sent with. */
  query: (async () => null) as Call,
  /** HTTP mutations and actions, with the `token` they were sent with. */
  http: (async () => null) as Call,
  refreshes: 0,
  set(snapshot: Snapshot) {
    fake.snapshot = snapshot
    fake.listeners.forEach((listener) => listener())
  },
}

const nameOf = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for('functionName')])

mock.module('@convex-dev/auth/browser', () => ({
  AuthClient: class {
    getSnapshot = () => fake.snapshot
    subscribe = (listener: () => void) => fake.listeners.push(listener)
    init = async () => fake.set({ ...fake.snapshot, isLoading: false })
    setSession = async (tokens: { accessToken: string }) => fake.set({ isLoading: false, token: tokens.accessToken })
    signOut = async () => fake.set({ isLoading: false, token: null })
    /** A forced refresh keeps the session and hands out a token valid for another hour, like the real client. */
    fetchAccessToken = async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      const { token } = fake.snapshot
      if (!forceRefreshToken || token === null) return token
      fake.refreshes++
      const session = JSON.parse(atob(token.split('.')[1])).sub as string
      fake.set({ isLoading: false, token: jwt(session) })
      return fake.snapshot.token
    }
  },
}))
mock.module('convex/browser', () => ({
  ConvexHttpClient: class {
    token?: string
    setAuth(token: string) {
      this.token = token
    }
    query = (ref: unknown, args: unknown) => fake.query(nameOf(ref), args, this.token)
    mutation = (ref: unknown, args: unknown) => fake.http(nameOf(ref), args, this.token)
    action = (ref: unknown, args: unknown) => fake.http(nameOf(ref), args, this.token)
  },
}))
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } })
process.env.VITE_CONVEX_URL = 'http://convex.test'
