import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, initializeAuth, inMemoryPersistence, type Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  connectFirestoreEmulator,
  persistentLocalCache,
  persistentMultipleTabManager,
  terminate,
  clearIndexedDbPersistence,
  type Firestore,
} from 'firebase/firestore';
import { publicEnv } from '@/lib/env';
import type { AuthPanel, PanelSlot } from '@/lib/constants/limits';

const firebaseConfig = {
  apiKey: publicEnv.NEXT_PUBLIC_FIREBASE_API_KEY || 'demo-api-key',
  authDomain: publicEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'pgpass-demo.firebaseapp.com',
  projectId: publicEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'pgpass-demo',
  messagingSenderId: publicEnv.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || undefined,
  appId: publicEnv.NEXT_PUBLIC_FIREBASE_APP_ID || '1:1234567890:web:abcdef',
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);

/**
 * Initialize Firestore for an app with an on-disk (IndexedDB) cache so repeat
 * page loads paint from the last-known data in <50ms while fresh data syncs in
 * the background — instead of waiting on a cold Listen-stream handshake every
 * time. `persistentMultipleTabManager` keeps the cache coherent across the up-to
 * -4 account tabs we support in one browser.
 *
 * Must run BEFORE any `getFirestore(app)` call for that app (settings freeze on
 * first use), so every Firestore accessor funnels through here. Falls back to a
 * plain in-memory instance if persistence can't initialize (private-mode /
 * storage-blocked browsers, or an already-initialized app during HMR).
 */
function initFirestoreWithCache(firebaseApp: FirebaseApp): Firestore {
  if (typeof window === 'undefined') return getFirestore(firebaseApp);
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // Already initialized (HMR) or persistence unavailable — reuse/plain instance.
    return getFirestore(firebaseApp);
  }
}

export const db = initFirestoreWithCache(app);

const PANEL_BASE_APP_NAMES: Record<Exclude<AuthPanel, 'owner'>, string> = {
  admin: 'pgpass-admin',
  resident: 'pgpass-resident',
};

const connectedEmulators = new WeakSet<Auth>();
const connectedDbEmulators = new WeakSet<Firestore>();

function maybeConnectAuthEmulator(authInstance: Auth): void {
  if (typeof window === 'undefined' || !publicEnv.NEXT_PUBLIC_USE_EMULATORS) return;
  if (connectedEmulators.has(authInstance)) return;
  try {
    if (!authInstance.emulatorConfig) {
      connectAuthEmulator(authInstance, 'http://localhost:9099', { disableWarnings: true });
    }
    connectedEmulators.add(authInstance);
  } catch {
    // Ignore emulator re-connection warnings in HMR
  }
}

function maybeConnectFirestoreEmulator(firestore: Firestore): void {
  if (typeof window === 'undefined' || !publicEnv.NEXT_PUBLIC_USE_EMULATORS) return;
  if (connectedDbEmulators.has(firestore)) return;
  try {
    // @ts-expect-error _settingsFrozen is an internal Firestore flag not exposed on the public type
    if (!firestore._settingsFrozen) {
      connectFirestoreEmulator(firestore, 'localhost', 8080);
    }
    connectedDbEmulators.add(firestore);
  } catch {
    // Ignore emulator re-connection warnings in HMR
  }
}

function getPanelApp(panel: AuthPanel, slot: PanelSlot = 0): FirebaseApp {
  if (panel === 'owner' && slot === 0) return app;
  const appName =
    slot === 0
      ? PANEL_BASE_APP_NAMES[panel as Exclude<AuthPanel, 'owner'>]
      : `pgpass-${panel}-s${slot}`;
  return getApps().find((existing) => existing.name === appName) ?? initializeApp(firebaseConfig, appName);
}

/**
 * Return an isolated Firebase Auth instance for each `(panel, slot)`. Because
 * Firebase keys IndexedDB persistence by `auth.name` (the Firebase App name),
 * each account slot in every panel has its own auth store and never overwrites
 * or signs out other accounts in the same browser.
 */
export function getPanelAuth(panel: AuthPanel, slot: PanelSlot = 0): Auth {
  if (panel === 'owner' && slot === 0) {
    maybeConnectAuthEmulator(auth);
    return auth;
  }
  const panelAuth = getAuth(getPanelApp(panel, slot));
  maybeConnectAuthEmulator(panelAuth);
  return panelAuth;
}

/**
 * Ephemeral in-memory Firebase Auth instance used only to verify credentials
 * when all persistent browser slots are already occupied, preventing an
 * accidental overwrite of an active tab's IndexedDB login.
 */
export function getStagingLoginAuth(): Auth {
  const name = 'pgpass-login-staging';
  const existing = getApps().find((a) => a.name === name);
  if (existing) {
    const existingAuth = getAuth(existing);
    maybeConnectAuthEmulator(existingAuth);
    return existingAuth;
  }
  const stagingApp = initializeApp(firebaseConfig, name);
  const stagingAuth = initializeAuth(stagingApp, { persistence: inMemoryPersistence });
  maybeConnectAuthEmulator(stagingAuth);
  return stagingAuth;
}

/**
 * Return the Firestore client instance bound to `(panel, slot)`'s Firebase Auth
 * session so real-time `onSnapshot` listeners authenticate as that account.
 */
export function getPanelFirestore(panel: AuthPanel, slot: PanelSlot = 0): Firestore {
  if (panel === 'owner' && slot === 0) {
    maybeConnectFirestoreEmulator(db);
    return db;
  }
  const firestore = initFirestoreWithCache(getPanelApp(panel, slot));
  maybeConnectFirestoreEmulator(firestore);
  return firestore;
}

/**
 * Best-effort wipe of one (panel, slot)'s on-disk Firestore cache at logout, so
 * residents' names/phones/pass tokens and rent data don't stay in IndexedDB on
 * a shared device. Terminates that instance (the caller hard-navigates right
 * after, so it is never reused) and clears its persistence. Never throws and
 * never takes longer than `timeoutMs` — logout must not hang on it. When another
 * tab still has the same cache open, clearing is refused by the SDK; that's
 * fine (the data belongs to an account still signed in there).
 */
export async function clearPanelFirestoreCache(
  panel: AuthPanel,
  slot: PanelSlot = 0,
  timeoutMs = 1500
): Promise<void> {
  if (typeof window === 'undefined') return;
  const work = (async () => {
    try {
      const firestore = getPanelFirestore(panel, slot);
      await terminate(firestore);
      await clearIndexedDbPersistence(firestore);
    } catch {
      /* best-effort */
    }
  })();
  await Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))]);
}

// In development with emulators enabled, connect client SDK to emulators
if (typeof window !== 'undefined' && publicEnv.NEXT_PUBLIC_USE_EMULATORS) {
  maybeConnectAuthEmulator(auth);
  maybeConnectFirestoreEmulator(db);
}

export default app;
