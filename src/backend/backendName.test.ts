import { expect, test } from 'bun:test'
import { assertBackendName } from './backendName'

test('accepts an unset, supabase or mock VITE_BACKEND', () => {
  for (const name of [undefined, '', 'supabase', 'mock']) {
    expect(() => assertBackendName(name)).not.toThrow()
  }
})

test('rejects any other VITE_BACKEND', () => {
  for (const name of ['nope', 'Mock', 'mock ']) {
    expect(() => assertBackendName(name)).toThrow(`Unknown VITE_BACKEND "${name}"`)
  }
})
