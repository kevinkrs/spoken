// Must match the template ids in supabase/functions/process-note/templates.ts.
export const NOTE_TEMPLATES = ['todo', 'meeting', 'journal'] as const
export type NoteTemplate = (typeof NOTE_TEMPLATES)[number]

export type NoteRequest = {
  audioBlob: Blob
  template: NoteTemplate
}

export type NoteResponse = {
  title: string
  structured_transcript: string
}
