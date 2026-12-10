import { getSampleNotes } from '../data/sampleNotes'
import type { NoteResponse, NoteTemplate } from '../services/notes/types'
import type { Note } from '../types/note'
import type { Backend, User } from './types'

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const SESSION_KEY = 'spoken-demo-session'
const NOTES_KEY = 'spoken-demo-notes'

export const DEMO_USER: User = { id: 'demo-user', email: 'demo@example.com' }

const CANNED_NOTES: Record<NoteTemplate, NoteResponse> = {
  todo: {
    title: 'Errands for Saturday',
    structured_transcript: `- Pick up the bike from the repair shop
- Buy coffee beans and oat milk
- Call Sam about the trip in May
- Return the library books`,
  },
  meeting: {
    title: 'Weekly sync with the design team',
    structured_transcript: `### Discussed
- New onboarding flow is ready for testing
- Icons still need a dark-mode pass

### Decisions
- Ship the onboarding flow behind a flag next week

### Action items
- Mia: write the test plan
- Leo: finish the dark-mode icons by Thursday`,
  },
  journal: {
    title: 'A slow Sunday',
    structured_transcript: `Slept in, then walked along the river while the fog lifted.

- Finally finished the book I started in spring
- Cooked soup for the week
- Felt calm for the first time in a while

Tomorrow: keep the morning free of meetings.`,
  },
}

function exampleNotes(userId: string): Note[] {
  return [
    {
      id: 'demo-example-1',
      user_id: userId,
      title: 'Groceries and calls',
      structured_transcript: `- Buy tomatoes, basil and mozzarella
- Book a dentist appointment
- Reply to the landlord about the heating`,
      duration_seconds: 24,
      created_at: '2026-02-12T08:15:00Z',
    },
    {
      id: 'demo-example-2',
      user_id: userId,
      title: 'Project kickoff',
      structured_transcript: `### Goals
- Launch the beta by the end of March

### Action items
- Draft the roadmap
- Set up the weekly check-in`,
      duration_seconds: 142,
      created_at: '2026-02-11T16:40:00Z',
    },
    {
      id: 'demo-example-3',
      user_id: userId,
      title: 'Evening thoughts',
      structured_transcript: `Long day, but the hard conversation went better than expected.

- Grateful for a patient team
- Want to run twice this week`,
      duration_seconds: 63,
      created_at: '2026-02-10T21:05:00Z',
    },
  ]
}

const newestFirst = (a: Note, b: Note) => b.created_at.localeCompare(a.created_at)

/** Demo backend: one user without a password, notes in `storage`, canned replies. Audio and notes stay in the browser. */
export function createMockBackend(storage: KeyValueStorage, replyDelayMs = 1200): Backend {
  const listeners = new Set<(user: User | null) => void>()

  const readNotes = (): Note[] => JSON.parse(storage.getItem(NOTES_KEY) ?? '[]') as Note[]
  const writeNotes = (notes: Note[]) => storage.setItem(NOTES_KEY, JSON.stringify(notes))

  const setSession = (user: User | null) => {
    if (user) storage.setItem(SESSION_KEY, '1')
    else storage.removeItem(SESSION_KEY)
    listeners.forEach((listener) => listener(user))
  }

  const notAvailable = async () => {
    throw new Error('Not available in the demo.')
  }

  return {
    getUser: async () => (storage.getItem(SESSION_KEY) ? DEMO_USER : null),

    onAuthStateChange(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },

    signInWithEmailPassword: notAvailable,
    signUpWithEmailPassword: notAvailable,
    signInWithGoogle: notAvailable,
    signInDemo: async () => setSession(DEMO_USER),
    signOut: async () => setSession(null),

    async listNotes(userId) {
      if (storage.getItem(NOTES_KEY) === null) {
        const welcome = getSampleNotes(userId).map((note, i) => ({ ...note, id: `demo-welcome-${i}` }))
        writeNotes([...welcome, ...exampleNotes(userId)])
      }
      return readNotes()
        .filter((note) => note.user_id === userId)
        .sort(newestFirst)
    },

    async insertNotes(notes) {
      const created = notes.map((note) => ({
        title: null,
        created_at: new Date().toISOString(),
        ...note,
        id: crypto.randomUUID(),
      }))
      writeNotes([...created, ...readNotes()])
      return created
    },

    async deleteNote(id, userId) {
      writeNotes(readNotes().filter((note) => !(note.id === id && note.user_id === userId)))
    },

    async processNote({ template }) {
      // The delay lets the recorder's processing animation show, as with a real model call.
      await new Promise((resolve) => setTimeout(resolve, replyDelayMs))
      return CANNED_NOTES[template]
    },
  }
}
