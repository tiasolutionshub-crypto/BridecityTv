import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => ({
  base:
    process.env.BCC_PREVIEW === 'development'
      ? '/connect-v2-dev/'
      : command === 'build'
        ? '/connect-v2/'
        : '/',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: process.env.BCC_PREVIEW === 'development'
      ? 5174
      : 5173,
    strictPort: true,
  },
}))
