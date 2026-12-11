import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabaseClient'
import type { NoteResponse } from '../services/notes/types'
import type { Note } from '../types/note'
import type { Backend } from './types'

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const dataUrl = reader.result as string
      // Strip the data URL prefix (e.g. "data:audio/webm;base64,")
      const base64 = dataUrl.split(',')[1]
      resolve(base64)
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export const supabaseBackend: Backend = {
  async getUser() {
    const { data, error } = await supabase.auth.getUser()
    if (error) {
      console.error('Error getting Supabase user', error)
    }
    return data.user ?? null
  },

  onAuthStateChange(callback) {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      callback(session?.user ?? null)
    })
    return () => subscription.unsubscribe()
  },

  async signInWithEmailPassword(email, password) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      throw error
    }
  },

  async signUpWithEmailPassword(email, password) {
    const { data, error } = await supabase.auth.signUp({ email, password })
    if (error) {
      throw error
    }
    return { confirmEmail: data.session === null }
  },

  async signInWithGoogle() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin + import.meta.env.BASE_URL,
      },
    })
    if (error) {
      throw error
    }
  },

  async signOut() {
    const { error } = await supabase.auth.signOut()
    if (error) {
      throw error
    }
  },

  async listNotes(userId) {
    const { data, error } = await supabase
      .from('notes')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (error) {
      throw error
    }
    return (data ?? []) as Note[]
  },

  async insertNotes(notes) {
    const { data, error } = await supabase.from('notes').insert(notes).select('*')
    if (error) {
      throw error
    }
    return (data ?? []) as Note[]
  },

  async deleteNote(id, userId) {
    const { error } = await supabase.from('notes').delete().eq('id', id).eq('user_id', userId)
    if (error) {
      throw error
    }
  },

  async processNote(request) {
    const audio_base64 = await blobToBase64(request.audioBlob)
    const mime_type = request.audioBlob.type || 'audio/webm'

    const { data, error } = await supabase.functions.invoke('process-note', {
      body: {
        audio_base64,
        mime_type,
        template: request.template,
      },
    })

    if (error) {
      // The function returns short, user-safe messages such as "Daily note limit reached".
      const body = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
      throw new Error(body?.error ?? `Note processing failed: ${error.message}`)
    }

    const response = data as NoteResponse
    if (!response.title || !response.structured_transcript) {
      throw new Error('Invalid response from note processing: missing title or structured_transcript')
    }

    return response
  },
}
