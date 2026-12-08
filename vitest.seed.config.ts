import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Demo-data seeder (seed/). Run it with `npm run seed -- --target=…`
 * (scripts/seed.mjs picks the project, checks safety and sets the env).
 * Vitest is only the runner: it gives the seeder the app's `@` alias and the
 * `server-only` stub so it can call the PRODUCTION services directly.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    disableConsoleIntercept: true,
    include: ['seed/seed.spec.ts'],
    testTimeout: 60 * 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
      'server-only': path.resolve(__dirname, './tests/mocks/empty.ts'),
    },
  },
});
