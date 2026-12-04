import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Send /api requests to Flask, so the browser sees one origin and the
    // login session cookie works without cross-site cookie rules.
    proxy: {
      '/api': 'http://127.0.0.1:5000',
    },
  },
})
