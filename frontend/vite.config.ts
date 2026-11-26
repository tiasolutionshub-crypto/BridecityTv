import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => {
  const base = command === 'build'
    ? process.env.BCC_BUILD_BASE || '/'
    : '/'

  if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(base)) {
    throw new Error('Invalid BCC_BUILD_BASE')
  }

  return {
    base,
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/verify-email': {
          target: 'http://127.0.0.1:3100',
          changeOrigin: true,
        },
        '/api/v1': {
          target: 'http://127.0.0.1:3100',
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
  }
})
