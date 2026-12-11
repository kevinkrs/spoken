import { afterEach, expect, jest, setSystemTime, spyOn, test } from 'bun:test'
import { ConvexError } from 'convex/values'
import { fake, jwt } from './convex.fakes.test'
import type { User } from './types'

const { convexBackend, USER_LOOKUP_TIMEOUT_MS } = await import('./convex')

const alice: User = { id: 'alice', email: 'alice@example.com' }
const bob: User = { id: 'bob', email: 'bob@example.com' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const seen: (User | null)[] = []
convexBackend.onAuthStateChange((user) => seen.push(user))
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const signedOut = { isLoading: false, token: null }

afterEach(() => {
  seen.length = 0
  jest.useRealTimers()
})

test('getUser gives up on a lookup that never answers and reports the user once it does', async () => {
  const lookup = deferred<User>()
  fake.query = () => lookup.promise
  fake.snapshot = { isLoading: true, token: jwt('s-alice') }
  const error = spyOn(console, 'error').mockImplementation(() => {})
  jest.useFakeTimers()

  const user = convexBackend.getUser()
  await Promise.resolve()
  jest.advanceTimersByTime(USER_LOOKUP_TIMEOUT_MS)

  expect(await user).toBeNull()
  expect(error).toHaveBeenCalled()
  error.mockRestore()
  jest.useRealTimers()
  lookup.resolve(alice)
  await flush()
  expect(seen).toEqual([alice])
})

test('a slow lookup from before a sign-out does not sign the old user back in', async () => {
  fake.set(signedOut)
  const slow = deferred<User>()
  fake.query = () => slow.promise
  fake.set({ isLoading: false, token: jwt('s-bob') })
  fake.set(signedOut)
  slow.resolve(bob)
  await flush()
  expect(seen).toEqual([null])
})

test('a sign-in as someone else in another tab switches the user; a refresh of the same session does not', async () => {
  fake.set(signedOut)
  // Answers by the token the lookup was sent with, so a lookup shared with the previous session would show.
  fake.query = async (_name, _args, token) => (token === jwt('s-bob') ? bob : alice)
  fake.set({ isLoading: false, token: jwt('s-alice') })
  await flush()
  fake.set({ isLoading: false, token: jwt('s-alice') })
  await flush()
  expect(seen).toEqual([alice])
  fake.set({ isLoading: false, token: jwt('s-bob') })
  await flush()
  expect(seen).toEqual([alice, bob])
})

test('a lookup refused with a stale token is retried once with a refreshed one', async () => {
  fake.set(signedOut)
  let calls = 0
  fake.query = async () => {
    if (++calls === 1) throw new Error('token expired')
    return alice
  }
  fake.set({ isLoading: false, token: jwt('s-alice2') })
  await flush()
  expect(calls).toBe(2)
  expect(seen).toEqual([alice])
})

test('maps server errors to user-safe messages and hides everything else', async () => {
  fake.http = async () => {
    throw new ConvexError('Daily note limit reached')
  }
  await expect(convexBackend.deleteNote('n1', 'alice')).rejects.toThrow('Daily note limit reached')

  const error = spyOn(console, 'error').mockImplementation(() => {})
  fake.http = async () => {
    throw new Error('[CONVEX M(notes:remove)] Server Error, request id abc')
  }
  await expect(convexBackend.deleteNote('n1', 'alice')).rejects.toThrow('Something went wrong. Please try again.')
  expect(error).toHaveBeenCalled()
  error.mockRestore()
})

test('maps sign-up errors, reading the minimum password length from the error', async () => {
  const fail = (userError: object) => {
    fake.http = async () => ({ status: 'error', userError })
  }
  fail({ error: 'PASSWORD_TOO_SHORT', minimumLength: 8 })
  await expect(convexBackend.signUpWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Password must be at least 8 characters.')
  fail({ error: 'USERNAME_TOO_LONG', maximumLength: 100 })
  await expect(convexBackend.signUpWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Email is too long.')
  fail({ error: 'SOMETHING_NEW' })
  await expect(convexBackend.signUpWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Something went wrong. Please try again.')
})

test('sign-in fails at once when the backend is unreachable', async () => {
  fake.http = async () => {
    throw new TypeError('fetch failed')
  }
  const error = spyOn(console, 'error').mockImplementation(() => {})
  await expect(convexBackend.signInWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Something went wrong. Please try again.')
  error.mockRestore()
})

test('sign-up signs the user in and asks for no email confirmation', async () => {
  fake.set(signedOut)
  fake.http = async () => ({ status: 'complete', tokens: { accessToken: jwt('s-new'), refreshToken: 'r' } })
  fake.query = async () => alice
  expect(await convexBackend.signUpWithEmailPassword('Alice@Example.com ', 'pw')).toEqual({ confirmEmail: false })
  expect(seen).toEqual([null, alice])
})

test('insertNotes sends user_id and shows the server refusing a note for another user', async () => {
  const calls: unknown[] = []
  fake.http = async (name, args) => {
    calls.push([name, args])
    throw new ConvexError('Note belongs to another user')
  }
  const note = { user_id: bob.id, title: 'T', structured_transcript: '- milk', duration_seconds: 3 }

  await expect(convexBackend.insertNotes([note])).rejects.toThrow('Note belongs to another user')
  expect(calls).toEqual([['notes:insert', { notes: [{ ...note, created_at: undefined }] }]])
})

test('a refused token is refreshed and the call retried exactly once', async () => {
  fake.set({ isLoading: false, token: jwt('s-alice') })
  fake.refreshes = 0
  let calls = 0
  fake.http = async () => {
    calls++
    throw new Error('{"code":"Unauthenticated","message":"Could not verify token"}')
  }
  const error = spyOn(console, 'error').mockImplementation(() => {})
  await expect(convexBackend.deleteNote('n1', 'alice')).rejects.toThrow('Something went wrong. Please try again.')
  expect([calls, fake.refreshes]).toEqual([2, 1])

  calls = 0
  fake.http = async () => {
    calls++
    throw new Error('Server Error')
  }
  await expect(convexBackend.deleteNote('n1', 'alice')).rejects.toThrow('Something went wrong. Please try again.')
  expect(calls).toBe(1)
  error.mockRestore()
})

/** Refuses expired tokens like the deployment does. */
const server = (answer: (name: string) => unknown, calls: string[]) => async (name: string, _args: unknown, token?: string) => {
  const exp = JSON.parse(atob(token!.split('.')[1])).exp as number
  if (exp * 1000 < Date.now()) throw new Error('{"code":"Unauthenticated","message":"Token expired 6 seconds ago"}')
  calls.push(name)
  return answer(name)
}

test('a token that expires during the upload is refreshed before registerUpload and processAudio', async () => {
  fake.set({ isLoading: false, token: jwt('s-alice', 60) })
  const calls: string[] = []
  fake.http = server((name) => (name === 'process:generateUploadUrl' ? 'http://convex.test/upload' : { title: 'T' }), calls)
  const realFetch = globalThis.fetch
  try {
    globalThis.fetch = (async () => {
      // The upload takes longer than the 60 s the token had left.
      setSystemTime(new Date(Date.now() + 66_000))
      return Response.json({ storageId: 'st1' })
    }) as unknown as typeof fetch
    const request = { audioBlob: new Blob(['x'], { type: 'audio/webm' }), template: 'todo' as const }
    expect(await convexBackend.processNote(request)).toEqual({ title: 'T' })
    expect(calls).toEqual(['process:generateUploadUrl', 'process:registerUpload', 'process:processAudio'])
  } finally {
    globalThis.fetch = realFetch
    setSystemTime()
  }
})

test('a token about to expire is refreshed before the call instead of being sent', async () => {
  fake.set({ isLoading: false, token: jwt('s-alice', 5) })
  fake.refreshes = 0
  const calls: string[] = []
  // Expires mid-request: the server sees it only after the 5 s are up.
  fake.http = async (name, args, token) => {
    calls.push(name)
    const exp = JSON.parse(atob(token!.split('.')[1])).exp as number
    if (exp * 1000 < Date.now() + 10_000) throw new Error('{"code":"Unauthenticated","message":"Token expired"}')
    return null
  }
  await convexBackend.deleteNote('n1', 'alice')
  expect([calls, fake.refreshes]).toEqual([['notes:remove'], 1])
})

test('processNote reports a failed upload', async () => {
  fake.set({ isLoading: false, token: jwt('s-alice') })
  fake.http = server(() => 'http://convex.test/upload', [])
  const realFetch = globalThis.fetch
  const error = spyOn(console, 'error').mockImplementation(() => {})
  try {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    const request = { audioBlob: new Blob(['x'], { type: 'audio/webm' }), template: 'todo' as const }
    await expect(convexBackend.processNote(request)).rejects.toThrow('Audio upload failed: network error')
  } finally {
    globalThis.fetch = realFetch
    error.mockRestore()
  }
})
