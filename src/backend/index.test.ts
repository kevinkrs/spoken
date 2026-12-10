import { expect, test } from 'bun:test'

test('VITE_BACKEND=mock loads the mock backend', async () => {
  process.env.VITE_BACKEND = 'mock'
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem() {}, removeItem() {} } })

  const { backend } = await import('./index')

  expect(backend.signInDemo).toBeFunction()
})
