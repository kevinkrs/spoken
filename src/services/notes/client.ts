import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '../../lib/supabaseClient'
import type { NoteRequest, NoteResponse } from './types'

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

export async function processAudioNote(
  request: NoteRequest,
): Promise<NoteResponse> {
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
}
