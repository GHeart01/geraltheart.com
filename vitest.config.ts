import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Builds dist/ once before the tests, so `npm test` works on a clean checkout.
    globalSetup: ['tests/setup.ts'],
  },
});
