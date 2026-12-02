import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: Object.fromEntries(['accounts', 'specifications', 'workspace'].map((name, index) =>
      ['^/api/' + name + '(/|$)', 'http://127.0.0.1:' + (5101 + index)])),
  },
})
