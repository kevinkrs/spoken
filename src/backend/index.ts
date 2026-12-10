import type { Backend } from './types'

async function loadBackend(): Promise<Backend> {
  return (await import('./supabase')).supabaseBackend
}

export const backend = await loadBackend()
