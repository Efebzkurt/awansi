import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    // Not opened on start. deploy/up.sh restarts this server and prints the
    // address, and opening a tab each time left a new one behind on every
    // restart. VITE_OPEN=1 brings it back for a one-off.
    open: process.env.VITE_OPEN === '1',
    // The terminal daemon (cmd/awansid) serves both of these. Proxying keeps them
    // same-origin, so there is no CORS to configure and nothing is exposed off
    // localhost.
    proxy: {
      // Candle history and health. Plain request/response.
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      // The live feed. `ws: true` is the whole point, without it the upgrade
      // is served as an ordinary HTTP request and the socket never opens.
      '/ws': {
        target: 'ws://127.0.0.1:8787',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: { chunkSizeWarningLimit: 1500 },

  // Vitest reads this file too. `environment: 'jsdom'` is only what the
  // component tests need; the pure ones would run fine without a DOM, and
  // splitting the two environments would cost more than the DOM does.
  //
  // include names .test.js/.jsx under test/ and src/ both, because a test for a
  // pure function belongs next to the function and a test for a page does not.
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{js,jsx,mjs}', 'src/**/*.test.{js,jsx}'],
    setupFiles: ['./test/setup.js'],
    restoreMocks: true,
  },
})
