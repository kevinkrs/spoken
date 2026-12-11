import { AuthClient } from '@convex-dev/auth/browser'
import { ConvexHttpClient } from 'convex/browser'
import { ConvexError } from 'convex/values'
import { api } from '../../convex/_generated/api'
import type { Id } from '../../convex/_generated/dataModel'
import type { Backend, User } from './types'

// vite.config.ts fails the build when VITE_BACKEND=convex has no VITE_CONVEX_URL.
const url = import.meta.env.VITE_CONVEX_URL as string

/** How long the first load waits for the user lookup before showing the sign-in screen. */
export const USER_LOOKUP_TIMEOUT_MS = 5000

/** Access tokens live 60 s; one this close to expiry is refreshed before a call rather than sent. */
const REFRESH_MARGIN_MS = 15_000

// Every call goes over HTTP: a dead backend fails at once, where a websocket client would wait for a reconnect.
const http = new ConvexHttpClient(url)
const auth = new AuthClient({
  mode: 'spa',
  storage: localStorage,
  storageNamespace: url,
  authApi: {
    refreshSession: (refreshToken) => http.mutation(api.auth.refreshSession, { refreshToken }),
    signOut: async (refreshToken) => {
      await http.mutation(api.auth.signOut, { refreshToken })
    },
  },
})

const listeners = new Set<(user: User | null) => void>()
let session: string | null | undefined
let currentUser: Promise<User | null> = Promise.resolve(null)

function claimsOf(token: string): { sub?: unknown; exp?: unknown } | null {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
  } catch {
    return null
  }
}

/** The session id in the access token's `sub`: a refresh keeps it, another sign-in (also in another tab) changes it. */
function sessionOf(token: string | null) {
  if (token === null) return null
  const sub = claimsOf(token)?.sub
  return sub === undefined ? token : String(sub)
}

const expiresSoon = (token: string) => {
  const exp = claimsOf(token)?.exp
  return typeof exp !== 'number' || exp * 1000 - Date.now() < REFRESH_MARGIN_MS
}

const isAuthError = (err: unknown) => /Unauthenticated|InvalidAuthHeader|Token expired|Could not verify/i.test(String(err))

/**
 * Runs `call` with a client carrying an access token read right before the call, refreshed first when it is about
 * to expire, and retries once with a refreshed token when the server refuses it (e.g. the device slept).
 */
async function withSession<T>(call: (client: ConvexHttpClient) => Promise<T>): Promise<T> {
  const run = async (forceRefreshToken: boolean) => {
    const cached = await auth.fetchAccessToken({ forceRefreshToken: false })
    const token =
      cached !== null && (forceRefreshToken || expiresSoon(cached))
        ? await auth.fetchAccessToken({ forceRefreshToken: true })
        : cached
    const client = new ConvexHttpClient(url)
    if (token) client.setAuth(token)
    return await call(client)
  }
  try {
    return await run(false)
  } catch (err) {
    if (!isAuthError(err)) throw err
    return await run(true)
  }
}

/** Resolves the user whenever the session changes. */
function syncAuth() {
  const { isLoading, token } = auth.getSnapshot()
  if (isLoading || sessionOf(token) === session) return
  session = sessionOf(token)
  currentUser =
    session === null
      ? Promise.resolve(null)
      : withSession((client) => client.query(api.users.me, {})).then(
          (user) => user ?? null,
          (err: unknown) => {
            console.error('Error getting Convex user', err)
            return null
          },
        )
  const pending = currentUser
  // A slower lookup from before a sign-out or a new sign-in must not overwrite the newer user.
  void pending.then((user) => {
    if (pending === currentUser) listeners.forEach((listener) => listener(user))
  })
}
auth.subscribe(syncAuth)

/** The server throws ConvexError with short, user-safe messages such as "Daily note limit reached"; anything else is hidden. */
async function userSafe<T>(call: Promise<T>): Promise<T> {
  try {
    return await call
  } catch (err) {
    if (err instanceof ConvexError) throw new Error(String(err.data))
    console.error('Convex call failed', err)
    throw new Error('Something went wrong. Please try again.')
  }
}

const AUTH_ERRORS: Record<string, string> = {
  USERNAME_TAKEN: 'An account with this email already exists.',
  USERNAME_TOO_LONG: 'Email is too long.',
  USERNAME_HAS_INVALID_CHARACTERS: 'Email contains characters that are not allowed.',
  INVALID_CREDENTIALS: 'Invalid email or password.',
  USER_NOT_FOUND: 'Invalid email or password.',
  PASSWORD_TOO_LONG: 'Password is too long.',
  PASSWORD_TOO_COMMON: 'This password is too common. Please choose another one.',
  PASSWORD_HAS_SURROUNDING_WHITESPACE: "Password can't start or end with a space.",
  RATE_LIMITED: 'Too many attempts. Please try again later.',
}

async function passwordFlow(
  mutation: typeof api.auth.signInWithUsernamePassword | typeof api.auth.signUpWithUsernamePassword,
  email: string,
  password: string,
) {
  // The email is the username: unverified, and compared as typed, so normalise it.
  const result = await userSafe(http.mutation(mutation, { username: email.trim().toLowerCase(), password }))
  if (result.status !== 'complete') {
    const { userError } = result
    throw new Error(
      userError.error === 'PASSWORD_TOO_SHORT'
        ? `Password must be at least ${userError.minimumLength} characters.`
        : (AUTH_ERRORS[userError.error] ?? 'Something went wrong. Please try again.'),
    )
  }
  await auth.setSession(result.tokens)
  if ((await currentUserWithin()) === TIMED_OUT) throw new Error('Something went wrong. Please try again.')
}

const TIMED_OUT = Symbol('timed out')
async function currentUserWithin(): Promise<User | null | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      console.error('Convex user lookup timed out')
      resolve(TIMED_OUT)
    }, USER_LOOKUP_TIMEOUT_MS)
  })
  try {
    return await Promise.race([currentUser, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export const convexBackend: Backend = {
  async getUser() {
    await auth.init()
    // On timeout the sign-in screen shows until the lookup answers and the listeners get the user.
    const user = await currentUserWithin()
    return user === TIMED_OUT ? null : user
  },

  onAuthStateChange(callback) {
    listeners.add(callback)
    return () => listeners.delete(callback)
  },

  signInWithEmailPassword: (email, password) => passwordFlow(api.auth.signInWithUsernamePassword, email, password),

  async signUpWithEmailPassword(email, password) {
    await passwordFlow(api.auth.signUpWithUsernamePassword, email, password)
    return { confirmEmail: false }
  },

  signOut: () => auth.signOut(),

  listNotes: () => userSafe(withSession((client) => client.query(api.notes.list, {}))),

  async insertNotes(notes) {
    const rows = notes.map(({ user_id, title, structured_transcript, duration_seconds, created_at }) => ({
      user_id,
      title,
      structured_transcript,
      duration_seconds,
      created_at,
    }))
    return await userSafe(withSession((client) => client.mutation(api.notes.insert, { notes: rows })))
  },

  async deleteNote(id) {
    await userSafe(withSession((client) => client.mutation(api.notes.remove, { id: id as Id<'notes'> })))
  },

  async processNote(request) {
    // Each call reads the token anew: the upload can outlast a 60 s access token.
    const uploadUrl = await userSafe(withSession((client) => client.mutation(api.process.generateUploadUrl, {})))
    const upload = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': request.audioBlob.type || 'audio/webm' },
      body: request.audioBlob,
    }).catch((err: unknown) => {
      console.error('Audio upload failed', err)
      throw new Error('Audio upload failed: network error')
    })
    if (!upload.ok) throw new Error(`Audio upload failed: ${upload.status}`)
    const { storageId } = (await upload.json()) as { storageId: Id<'_storage'> }
    await userSafe(withSession((client) => client.mutation(api.process.registerUpload, { storageId })))
    return await userSafe(
      withSession((client) => client.action(api.process.processAudio, { storageId, template: request.template })),
    )
  },
}
