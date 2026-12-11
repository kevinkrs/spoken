import { expect, test } from 'bun:test'
import './convex.fakes.test'

test('VITE_BACKEND=mock loads the mock backend', async () => {
  process.env.VITE_BACKEND = 'mock'

  const { backend } = await import('./index')

  expect(backend.signInDemo).toBeFunction()
})

test('VITE_BACKEND=convex loads the Convex backend', async () => {
  process.env.VITE_BACKEND = 'convex'

  const { backend } = await import('./index?convex')

  expect(backend).toBe((await import('./convex')).convexBackend)
})
