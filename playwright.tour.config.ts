import { defineConfig, devices } from '@playwright/test';

/**
 * App tour — drives the real app like a person (visible cursor, typing, clicks)
 * through every panel, page, link and main flow, on realistic mock data.
 *
 * Run it with `npm run tour` (scripts/app-tour.mjs starts the emulators and the
 * app if needed, then calls this config). Results: tour-results/summary.md,
 * the HTML report in tour-results/report, videos + screenshots per step.
 *
 * Uses the system Chrome (no browser download). One worker: owner/resident
 * accounts are single-active-session, and the flows build on each other.
 */
const BASE_URL = process.env.TOUR_BASE_URL || 'http://localhost:5000';
const OUT = 'tour-results';

export default defineConfig({
  testDir: 'tour',
  testMatch: /\d\d-.*\.tour\.ts$/,
  outputDir: `${OUT}/artifacts`,
  globalSetup: './tour/seed.ts',
  globalTeardown: './tour/summary.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: `${OUT}/report`, open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    channel: 'chrome',
    ...devices['Desktop Chrome'],
    viewport: { width: 1366, height: 860 },
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    navigationTimeout: 90_000,
    actionTimeout: 25_000,
    video: process.env.TOUR_VIDEO === 'off' ? 'off' : { mode: 'on', size: { width: 1366, height: 860 } },
    trace: 'retain-on-failure',
    screenshot: 'off', // the tour takes its own named screenshots per step
    launchOptions: { slowMo: process.env.TOUR_PACE === 'human' ? 40 : 0 },
  },
});
