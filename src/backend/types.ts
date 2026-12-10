import type { NoteRequest, NoteResponse } from '../services/notes/types'
import type { Note } from '../types/note'

export type User = {
  id: string
  email?: string
}

export type NewNote = Omit<Note, 'id' | 'created_at'> & { created_at?: string }

export type Backend = {
  getUser: () => Promise<User | null>
  onAuthStateChange: (callback: (user: User | null) => void) => () => void
  signInWithEmailPassword: (email: string, password: string) => Promise<void>
  signUpWithEmailPassword: (email: string, password: string) => Promise<void>
  signInWithGoogle: () => Promise<void>
  /** Only the mock backend has it; the login screen then offers the demo instead of the sign-in form. */
  signInDemo?: () => Promise<void>
  signOut: () => Promise<void>
  /** Newest first. */
  listNotes: (userId: string) => Promise<Note[]>
  insertNotes: (notes: NewNote[]) => Promise<Note[]>
  deleteNote: (id: string, userId: string) => Promise<void>
  processNote: (request: NoteRequest) => Promise<NoteResponse>
}
