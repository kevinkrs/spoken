import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { assertBackendName, assertConvexUrl } from './src/backend/backendName'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  assertBackendName(env.VITE_BACKEND)
  assertConvexUrl(env.VITE_BACKEND, env.VITE_CONVEX_URL)

  return {
    base: '/spoken/',
    plugins: [
      react({
        babel: {
          plugins: [['babel-plugin-react-compiler']],
        },
      }),
    ],
  }
})
