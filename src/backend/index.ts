// One dynamic import per backend, so a build only ships the backend it selected (Vite replaces VITE_BACKEND at build time).
export const backend =
  import.meta.env.VITE_BACKEND === 'mock'
    ? (await import('./mock')).createMockBackend(localStorage)
    : (await import('./supabase')).supabaseBackend
