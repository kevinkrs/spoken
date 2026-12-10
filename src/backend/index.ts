import type { Backend } from './types'

export const IS_DEMO = import.meta.env.VITE_BACKEND === 'mock'

// One dynamic import per backend, so a build only ships the backend it selected (Vite replaces VITE_BACKEND at build time).
async function loadBackend(): Promise<Backend> {
  if (import.meta.env.VITE_BACKEND === 'mock') {
    return (await import('./mock')).createMockBackend(localStorage)
  }
  if (!import.meta.env.VITE_BACKEND || import.meta.env.VITE_BACKEND === 'supabase') {
    return (await import('./supabase')).supabaseBackend
  }
  throw new Error(`Unknown VITE_BACKEND "${import.meta.env.VITE_BACKEND}"; use supabase or mock.`)
}

export const backend = await loadBackend()
