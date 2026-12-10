import { useCallback, useEffect, useState } from 'react'
import { backend } from '../backend'
import { getSampleNotes } from '../data/sampleNotes'
import type { Note } from '../types/note'

type UseNotesResult = {
  notes: Note[]
  isLoading: boolean
  error: string | null
  createNote: (input: { structured_transcript: string; durationSeconds: number; title?: string }) => Promise<void>
  deleteNote: (id: string) => Promise<void>
}

export function useNotes(userId: string | undefined): UseNotesResult {
  const [notes, setNotes] = useState<Note[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [prevUserId, setPrevUserId] = useState(userId)

  // Reset during render on sign-out: https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  if (userId !== prevUserId) {
    setPrevUserId(userId)
    if (!userId) {
      setNotes([])
      setIsLoading(false)
      setError(null)
    }
  }

  useEffect(() => {
    if (!userId) return

    let cancelled = false

    const load = async () => {
      setIsLoading(true)
      setError(null)
      let loaded: Note[]
      try {
        loaded = await backend.listNotes(userId)
      } catch (queryError) {
        if (cancelled) return
        console.error('Error loading notes', queryError)
        setError('Unable to load notes.')
        setNotes([])
        setIsLoading(false)
        return
      }

      if (cancelled) return

      // Auto-seed: if the user has no notes, insert sample data
      if (loaded.length === 0) {
        try {
          const seededNotes = await backend.insertNotes(getSampleNotes(userId))
          if (cancelled) return
          // Sort seeded notes newest-first to match the query order
          seededNotes.sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
          )
          setNotes(seededNotes)
        } catch (seedError) {
          if (cancelled) return
          console.error('Error seeding sample notes', seedError)
          // Non-fatal — just show empty state
          setNotes([])
        }
      } else {
        setNotes(loaded)
      }

      setIsLoading(false)
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [userId])

  const createNote = useCallback(
    async (input: { structured_transcript: string; durationSeconds: number; title?: string }) => {
      if (!userId) {
        return
      }

      let created: Note[]
      try {
        created = await backend.insertNotes([
          {
            user_id: userId,
            structured_transcript: input.structured_transcript.trim(),
            duration_seconds: Math.max(0, Math.round(input.durationSeconds)),
            ...(input.title ? { title: input.title } : {}),
          },
        ])
      } catch (insertError) {
        console.error('Error creating note', insertError)
        throw insertError
      }

      setNotes((prev) => [...created, ...prev])
    },
    [userId],
  )

  const deleteNote = useCallback(
    async (id: string) => {
      if (!userId) return

      try {
        await backend.deleteNote(id, userId)
      } catch (deleteError) {
        console.error('Error deleting note', deleteError)
        throw deleteError
      }

      setNotes((prev) => prev.filter((n) => n.id !== id))
    },
    [userId],
  )

  return { notes, isLoading, error, createNote, deleteNote }
}
