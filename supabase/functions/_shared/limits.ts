/** Reads a setting by name, e.g. `(name) => Deno.env.get(name)` or `(name) => process.env[name]`. */
export type Env = (name: string) => string | undefined

/** Throws on a non-numeric or negative value, so a bad config fails closed instead of disabling the check. */
export function numberEnv(env: Env, name: string, fallback: number): number {
  const raw = env(name) || String(fallback)
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number (got ${raw})`)
  return value
}

export const isAudioMime = (mimeType: string) => /^audio\/[\w.+-]+(;.*)?$/.test(mimeType)
