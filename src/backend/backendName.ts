// Checked in vite.config.ts so a typo fails the build instead of silently shipping the Supabase backend.
export function assertBackendName(name: string | undefined): void {
  if (name && name !== 'supabase' && name !== 'convex' && name !== 'mock') {
    throw new Error(`Unknown VITE_BACKEND "${name}"; use supabase, convex or mock.`)
  }
}

// The Convex client throws on these at startup (validateDeploymentUrl in convex/common), which would ship a blank page.
export function assertConvexUrl(name: string | undefined, url: string | undefined): void {
  if (name !== 'convex') return
  if (!url) throw new Error('VITE_BACKEND=convex needs VITE_CONVEX_URL.')
  if (!/^https?:\/\//.test(url) || !URL.canParse(url) || url.endsWith('.convex.site')) {
    throw new Error(`VITE_CONVEX_URL must be the deployment URL (http(s)://..., not the .convex.site one); got "${url}".`)
  }
}
