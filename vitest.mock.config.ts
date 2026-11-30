import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Mock FLOW suite — exercises each panel's full CRUD + cross-account isolation
 * against a LOCAL Firestore + Auth emulator with realistic seeded data.
 *
 *   npm run mock               # boots a throwaway emulator via `firebase emulators:exec`
 *   npm run mock:running       # reuses an emulator you already started
 *
 * Kept OUT of the default `npm test` (which only runs tests/unit) because it
 * needs the emulators. `server-only` is stubbed (same as the unit config) so the
 * server services can be imported directly into the Node test runner. It talks
 * ONLY to the emulator — never a real database.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Let the seed spec print the mock login credentials (Vitest otherwise hides
    // console output from passing tests).
    disableConsoleIntercept: true,
    include: ['mock/flows/**/*.test.ts', 'mock/seed.spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 90_000,
    // Flows mutate shared emulator state and each file re-seeds in beforeAll,
    // so run files serially to keep them independent.
    fileParallelism: false,
    // Set BEFORE any module loads so firebase-admin initializes in emulator mode
    // (emulator hosts + gRPC transport, never real Google credentials). The
    // `emulators:exec` wrapper also exports the *_EMULATOR_HOST vars; these are a
    // belt-and-braces default for the `:running` variants.
    env: {
      NEXT_PUBLIC_USE_EMULATORS: 'true',
      FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'pgpass-demo',
      NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'demo-api-key',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
      'server-only': path.resolve(__dirname, './tests/mocks/empty.ts'),
    },
  },
});
