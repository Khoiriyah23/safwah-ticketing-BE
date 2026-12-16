import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    setupFiles: ['./tests/setup.ts'],
    // Starting a real MongoDB takes a few seconds the first time.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
})