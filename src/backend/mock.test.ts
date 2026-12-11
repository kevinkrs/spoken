import { describe, expect, test } from 'bun:test'
import { NOTE_TEMPLATES } from '../services/notes/types'
import { createMockBackend, DEMO_USER } from './mock'

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

describe('mock backend', () => {
  test('signs the demo user in and out and tells listeners', async () => {
    const storage = memoryStorage()
    const backend = createMockBackend(storage, 0)
    const seen: unknown[] = []
    const unsubscribe = backend.onAuthStateChange((user) => seen.push(user))

    expect(await backend.getUser()).toBeNull()
    await backend.signInDemo!()
    expect(await backend.getUser()).toEqual(DEMO_USER)
    expect(await createMockBackend(storage, 0).getUser()).toEqual(DEMO_USER)
    await backend.signOut()
    expect(await backend.getUser()).toBeNull()
    unsubscribe()
    await backend.signInDemo!()

    expect(seen).toEqual([DEMO_USER, null])
  })

  test('password sign-in and sign-up are not available', async () => {
    const backend = createMockBackend(memoryStorage(), 0)
    await expect(backend.signInWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Not available in the demo.')
    await expect(backend.signUpWithEmailPassword('a@b.c', 'x')).rejects.toThrow('Not available in the demo.')
  })

  test('seeds the welcome note and examples once, newest first', async () => {
    const storage = memoryStorage()
    const backend = createMockBackend(storage, 0)

    const notes = await backend.listNotes(DEMO_USER.id)
    expect(notes.length).toBe(4)
    expect(notes.some((note) => note.title === 'Welcome to Spoken!')).toBe(true)
    expect(notes.map((note) => note.created_at)).toEqual(
      [...notes.map((note) => note.created_at)].sort().reverse(),
    )

    for (const note of notes) await backend.deleteNote(note.id, DEMO_USER.id)
    expect(await backend.listNotes(DEMO_USER.id)).toEqual([])
  })

  test('inserted notes persist across instances and can be deleted', async () => {
    const storage = memoryStorage()
    const backend = createMockBackend(storage, 0)
    await backend.listNotes(DEMO_USER.id)

    const [created] = await backend.insertNotes([
      { user_id: DEMO_USER.id, structured_transcript: '- Buy milk', duration_seconds: 3 },
    ])
    expect(created.id).toBeTruthy()
    expect(created.title).toBeNull()

    const reloaded = await createMockBackend(storage, 0).listNotes(DEMO_USER.id)
    expect(reloaded[0]).toEqual(created)

    await backend.deleteNote(created.id, DEMO_USER.id)
    expect((await backend.listNotes(DEMO_USER.id)).some((note) => note.id === created.id)).toBe(false)
  })

  test('returns a canned plain-bullet note for every template', async () => {
    const backend = createMockBackend(memoryStorage(), 0)
    for (const template of NOTE_TEMPLATES) {
      const reply = await backend.processNote({ audioBlob: new Blob(['x']), template })
      expect(reply.title).toBeTruthy()
      expect(reply.structured_transcript).toContain('- ')
      expect(reply.structured_transcript).not.toContain('- [ ]')
    }
  })
})
