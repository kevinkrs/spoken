// Checked in vite.config.ts so a typo fails the build instead of silently shipping the Supabase backend.
export function assertBackendName(name: string | undefined): void {
  if (name && name !== 'supabase' && name !== 'mock') {
    throw new Error(`Unknown VITE_BACKEND "${name}"; use supabase or mock.`)
  }
}
