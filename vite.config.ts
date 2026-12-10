import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { assertBackendName } from './src/backend/backendName'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  assertBackendName(loadEnv(mode, process.cwd(), '').VITE_BACKEND)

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
