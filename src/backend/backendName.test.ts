import { expect, test } from 'bun:test'
import { assertBackendName, assertConvexUrl } from './backendName'

test('accepts an unset, supabase, convex or mock VITE_BACKEND', () => {
  for (const name of [undefined, '', 'supabase', 'convex', 'mock']) {
    expect(() => assertBackendName(name)).not.toThrow()
  }
})

test('rejects any other VITE_BACKEND', () => {
  for (const name of ['nope', 'Mock', 'mock ', 'Convex']) {
    expect(() => assertBackendName(name)).toThrow(`Unknown VITE_BACKEND "${name}"`)
  }
})

test('VITE_BACKEND=convex needs VITE_CONVEX_URL', () => {
  expect(() => assertConvexUrl('convex', undefined)).toThrow('VITE_BACKEND=convex needs VITE_CONVEX_URL.')
  expect(() => assertConvexUrl('convex', '')).toThrow('VITE_BACKEND=convex needs VITE_CONVEX_URL.')
  expect(() => assertConvexUrl('convex', 'http://127.0.0.1:3210')).not.toThrow()
  expect(() => assertConvexUrl('supabase', undefined)).not.toThrow()
})

test('VITE_CONVEX_URL must be an http(s) deployment URL, not the .convex.site one', () => {
  for (const url of ['https://happy-otter-123.convex.site', 'happy-otter-123.convex.cloud', 'ws://127.0.0.1:3210', 'http://']) {
    expect(() => assertConvexUrl('convex', url)).toThrow('VITE_CONVEX_URL must be the deployment URL')
  }
  expect(() => assertConvexUrl('convex', 'https://happy-otter-123.convex.cloud')).not.toThrow()
})
