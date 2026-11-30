/**
 * Shared setup for the mock flow specs. Points the Admin SDK at the local
 * emulators and (re)seeds the scenario before each flow file runs, so every flow
 * starts from the same known, realistic state.
 */
import { beforeAll } from 'vitest';
import { seed } from '../seed';

export function seedBeforeAll(): void {
  beforeAll(async () => {
    process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
    process.env.NEXT_PUBLIC_USE_EMULATORS ||= 'true';
    await seed();
  }, 60_000);
}

/** Expect an async call to reject with an AppError of a given HTTP status. */
export async function expectStatus(fn: () => Promise<unknown>, status: number): Promise<void> {
  try {
    await fn();
  } catch (e) {
    const got = (e as { statusCode?: number; status?: number })?.statusCode ??
      (e as { status?: number })?.status;
    if (got === status) return;
    throw new Error(`Expected AppError ${status} but got ${got ?? 'a different error'}: ${(e as Error)?.message}`);
  }
  throw new Error(`Expected the call to reject with ${status} but it resolved`);
}
