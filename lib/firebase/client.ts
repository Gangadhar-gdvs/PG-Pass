import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, initializeAuth, inMemoryPersistence, type Auth } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore';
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
export const db = getFirestore(app);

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
  const firestore = getFirestore(getPanelApp(panel, slot));
  maybeConnectFirestoreEmulator(firestore);
  return firestore;
}

// In development with emulators enabled, connect client SDK to emulators
if (typeof window !== 'undefined' && publicEnv.NEXT_PUBLIC_USE_EMULATORS) {
  maybeConnectAuthEmulator(auth);
  maybeConnectFirestoreEmulator(db);
}

export default app;
