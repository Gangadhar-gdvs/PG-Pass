'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Bell, ChevronDown, Search, UserPlus, Plus } from 'lucide-react';
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  getIdTokenResult,
  type User,
} from 'firebase/auth';
import toast from 'react-hot-toast';
import { IdleLogout } from '@/components/auth/IdleLogout';
import { clearLocalData } from '@/lib/client/localData';
import { getPanelAuth, getStagingLoginAuth } from '@/lib/firebase';
import type { PanelSlot } from '@/lib/constants/limits';
import {
  clearTabSlot,
  getTabSlot,
  installPanelFetchInterceptor,
  pickNextFreeSlot,
  setTabExpectedUid,
  setTabSlot,
  syncSlotQueryParam,
  withSlotParam,
} from '@/lib/client/tabSession';
import { errorMessage, readApiError } from '@/lib/utils';
import { validateEmail, validatePassword } from '@/lib/security';
import { apiGet, addResponseInterceptor, SessionExpiredError } from '@/lib/client/api';
import { ADMIN_PERMISSIONS, type AdminPermission } from '@/lib/constants/permissions';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { StatGridSkeleton, ListSkeleton } from '@/components/ui/skeletons';
import { LoadError } from '@/components/ui/load-error';
import { Logo } from '@/components/brand/Logo';
import { AuthLoader } from '@/components/brand/AuthShell';
import { useScrolled } from '@/hooks/useScrolled';
import { AdminLogin } from './AdminLogin';
import { NavPendingContent } from '@/components/ui/nav-pending-content';
import { AdminSidebar } from './AdminSidebar';
import { BottomTabBar, type TabItem } from '@/components/ui/bottom-tab-bar';
import type { Icon3DName } from '@/components/brand/Icon3D';
import { AdminContext, type AdminContextValue } from './AdminContext';
import { adminHref, adminSectionOf, isPathBasedAdmin } from './adminHref';
import { adminNavFor } from './adminNav';
import type { AdminMe, AdminSection } from './adminTypes';

/**
 * The admin console shell (rendered by `app/admin/layout.tsx` around every
 * `/admin/*` page). Owns:
 *  - the admin auth gate: per-tab admin slot (`setTabSlot('admin', …)`), the
 *    isolated admin Firebase Auth + `{ admin: true }` claim check, the sign-in
 *    form, session-loss teardown and "Sign in another admin";
 *  - `/api/admin/me` (tier + permissions) → nav gating + `useAdmin().can()`;
 *  - the sidebar, top bar and phone bottom nav.
 * Pages render only once the session AND permissions are known, so they never
 * fire admin APIs before the session cookie exists (R-A1).
 */
/** 3D icon + tint per console page for the phone Menu / quick-action sheets. */
const ADMIN_TILE: Record<AdminSection, { icon3d: Icon3DName; tint: NonNullable<TabItem['tint']> }> = {
  overview: { icon3d: 'chart', tint: 'violet' },
  pgs: { icon3d: 'building', tint: 'indigo' },
  residents: { icon3d: 'users', tint: 'sky' },
  upgrades: { icon3d: 'rupee', tint: 'mint' },
  logs: { icon3d: 'alert', tint: 'peach' },
  support: { icon3d: 'bell-purple', tint: 'violet' },
  admins: { icon3d: 'staff', tint: 'indigo' },
};

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/admin';
  const router = useRouter();
  const section = adminSectionOf(pathname);

  const [adminSlot, setAdminSlot] = useState<PanelSlot>(0);
  const [slotReady, setSlotReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  // Verified admin status from the Firebase custom claim `{ admin: true }`. A
  // signed-in Firebase user is NOT an admin until this is confirmed, so we never
  // render the console (and never fire admin APIs that would 403) for them.
  const [isAdmin, setIsAdmin] = useState(false);
  // Set only when admin auth is signed out AND owner auth holds a non-admin
  // account — lets an owner who navigates to `/admin` see "Not an admin account"
  // without ever letting owner logins disturb an active admin session.
  const [nonAdminSignedIn, setNonAdminSignedIn] = useState(false);
  // True while a signed-in user's admin claim is being fetched (a network
  // round-trip). Until it resolves we must NOT call them "not an admin" — that
  // is what made a correct admin login flash the "Not an admin account" error.
  const [claimChecking, setClaimChecking] = useState(false);

  // Sign-in form (no public registration).
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // True while handleAuthSubmit is signing in. Firebase fires onAuthStateChanged
  // DURING signInWithEmailAndPassword — before POST /api/auth/session has set the
  // session cookie — so the listener must not load admin data then (it 401s).
  // The form handler loads it once the session exists (R-A1).
  const formSignInRef = useRef(false);

  // Current admin's own tier + permissions (gates nav + pages).
  const [me, setMe] = useState<AdminMe | null>(null);
  const [meError, setMeError] = useState<string | null>(null);

  // Shell-level UI state.
  const [search, setSearch] = useState('');
  const [navCounts, setNavCounts] = useState<Partial<Record<AdminSection, number>>>({});
  const [profileOpen, setProfileOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const topSearchRef = useRef<HTMLInputElement>(null);

  // Close the account menu on navigation ("adjust state during render").
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setProfileOpen(false);
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem('pgpass_admin_sidebar_collapsed') === '1';
      if (saved) queueMicrotask(() => setSidebarCollapsed(true));
    } catch {
      /* ignore */
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (topSearchRef.current) {
          e.preventDefault();
          topSearchRef.current.focus();
        }
      } else if (e.key === 'Escape') {
        setProfileOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pgpass_admin_sidebar_collapsed', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  // Header goes transparent at the top of the page, solid on scroll. Called
  // unconditionally before any early return.
  const headerScrolled = useScrolled(8);

  // Load the signed-in admin's own tier + permissions (ungated endpoint). A 401
  // is handled by the response interceptor (back to sign-in); anything else is
  // shown as a retryable error instead of an empty console.
  const loadMe = useCallback(async () => {
    setMeError(null);
    try {
      const data = await apiGet<{ adminRole?: 'super' | 'staff'; permissions?: string[] }>('/api/admin/me');
      setMe({ adminRole: data.adminRole, permissions: data.permissions || [] });
    } catch (e: unknown) {
      if (e instanceof SessionExpiredError) return;
      setMeError(errorMessage(e, "We couldn't load your admin access. Please check your connection and try again."));
    }
  }, []);

  // Initialize per-tab admin slot once on mount before subscribing to Firebase Auth.
  useEffect(() => {
    installPanelFetchInterceptor();
    const resolvedSlot: PanelSlot = getTabSlot('admin') ?? 0;
    setTabSlot('admin', resolvedSlot);
    syncSlotQueryParam(resolvedSlot);
    queueMicrotask(() => {
      setAdminSlot(resolvedSlot);
      setSlotReady(true);
    });
  }, []);

  // Listen to the isolated Admin Firebase Auth state for `adminSlot` and verify
  // `{ admin: true }` before entering the console. Other admin slots and
  // owner/resident logins live in separate Firebase Auth instances + cookies so
  // they never overwrite each other. Only on slot 0 when admin auth is signed
  // out do we check whether the owner panel holds a non-admin session so
  // `/admin` can warn instead of silently hiding the role error.
  useEffect(() => {
    if (!slotReady) return;
    const adminAuth = getPanelAuth('admin', adminSlot);
    const ownerAuth = getPanelAuth('owner', 0);
    let active = true;
    let adminResolved = false;
    let ownerResolved = adminSlot !== 0;
    let hasAdminSession = false;

    const maybeFinishInit = () => {
      if (!active) return;
      if (hasAdminSession || (adminResolved && ownerResolved)) {
        setIsInitializing(false);
      }
    };

    const unsubOwner =
      adminSlot === 0
        ? onAuthStateChanged(ownerAuth, async (ownerUser) => {
            if (!active) return;
            let ownerHasAdmin = false;
            if (ownerUser) {
              try {
                const token = await getIdTokenResult(ownerUser);
                ownerHasAdmin = token.claims.admin === true;
              } catch {
                ownerHasAdmin = false;
              }
            }
            ownerResolved = true;
            if (!active || hasAdminSession) return;
            setNonAdminSignedIn(!!ownerUser && !ownerHasAdmin);
            maybeFinishInit();
          })
        : () => {};

    const unsubAdmin = onAuthStateChanged(adminAuth, async (user) => {
      if (!active) return;
      // Captured synchronously: Firebase invokes this listener from inside
      // signInWithEmailAndPassword, so a form sign-in is still flagged here even
      // if handleAuthSubmit finishes before the awaits below (no double load).
      const formInFlight = formSignInRef.current;
      setCurrentUser(user);
      if (user) {
        setClaimChecking(true);
        // Force-refresh so a claim granted after the user last signed in (via
        // the bootstrap script / claims route) is picked up without re-login.
        let admin = false;
        try {
          const token = await getIdTokenResult(user, true);
          admin = token.claims.admin === true;
        } catch {
          admin = false;
        }
        if (!active) return;
        hasAdminSession = admin;
        adminResolved = true;
        setIsAdmin(admin);
        setClaimChecking(false);
        if (admin) {
          setNonAdminSignedIn(false);
          setTabSlot('admin', adminSlot);
          syncSlotQueryParam(adminSlot);
          // Form sign-in in progress: the console stays on its loading state
          // until handleAuthSubmit has the session cookie and loads `me` (it
          // also pins the expected uid once that session exists).
          if (!formInFlight) {
            // Account-switch guard: every admin API call now carries this uid;
            // the server answers 409 ACCOUNT_SWITCHED if the slot's cookie
            // belongs to someone else and the tab reloads.
            setTabExpectedUid('admin', user.uid);
            await loadMe();
          }
        } else {
          setTabExpectedUid('admin', null);
          setMe(null);
        }
        setIsInitializing(false);
      } else {
        hasAdminSession = false;
        adminResolved = true;
        setClaimChecking(false);
        setTabExpectedUid('admin', null);
        setIsAdmin(false);
        setMe(null);
        maybeFinishInit();
      }
    });

    return () => {
      active = false;
      unsubAdmin();
      unsubOwner();
    };
    // `loadMe` is stable (useCallback); re-subscribe only when the active admin slot changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotReady, adminSlot]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');

    const ev = validateEmail(email);
    if (!ev.valid) {
      setAuthError(ev.error || 'Please enter a valid admin email address');
      return;
    }
    const pw = validatePassword(password, 'signin');
    if (!pw.valid) {
      setAuthError(pw.error || 'Please enter your admin password');
      return;
    }

    setSubmitting(true);
    formSignInRef.current = true;

    const candidateSlot = adminSlot > 0 ? adminSlot : pickNextFreeSlot('admin');
    const authInstance = candidateSlot !== null ? getPanelAuth('admin', candidateSlot) : getStagingLoginAuth();
    try {
      const userCredential = await signInWithEmailAndPassword(authInstance, ev.cleaned, password);

      // Verify the admin custom claim BEFORE establishing a session. A valid
      // Firebase login is not enough — only accounts bootstrapped with
      // `{ admin: true }` may enter the console.
      const token = await getIdTokenResult(userCredential.user, true);
      if (token.claims.admin !== true) {
        await signOut(authInstance).catch(() => {});
        setIsAdmin(false);
        throw new Error(
          'This account is not an authorized administrator. Admin access is restricted to provisioned admin accounts.'
        );
      }

      // `mode: 'login'` is required: the session route treats a missing mode as
      // a background refresh, which refuses to mint a session for a new browser.
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PGPass-Panel': 'admin' },
        body: JSON.stringify({ idToken: token.token, mode: 'login', slot: candidateSlot ?? undefined }),
      });
      if (!res.ok) {
        await signOut(authInstance).catch(() => {});
        throw new Error(await readApiError(res, 'Could not start a secure admin session. Please try again.'));
      }
      const data = await res.json().catch(() => ({}));
      const assignedSlot: PanelSlot = typeof data.slot === 'number' ? (data.slot as PanelSlot) : (candidateSlot ?? 0);

      const targetAuth = getPanelAuth('admin', assignedSlot);
      let finalUser = userCredential.user;
      if (targetAuth !== authInstance) {
        if (targetAuth.currentUser?.uid !== userCredential.user.uid) {
          const synced = await signInWithEmailAndPassword(targetAuth, ev.cleaned, password).catch(() => null);
          if (synced) finalUser = synced.user;
        } else if (targetAuth.currentUser) {
          finalUser = targetAuth.currentUser;
        }
        await signOut(authInstance).catch(() => {});
      }

      setTabSlot('admin', assignedSlot);
      syncSlotQueryParam(assignedSlot);
      setTabExpectedUid('admin', finalUser.uid);
      setAdminSlot(assignedSlot);
      setCurrentUser(finalUser);
      setIsAdmin(true);
      toast.success('Admin authenticated successfully');
      // The session cookie now exists — load permissions exactly once here
      // (the auth listener skipped it while the sign-in was in flight).
      formSignInRef.current = false;
      await loadMe();
    } catch (err: unknown) {
      console.error(err);
      const code =
        err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : '';
      let msg = 'Authentication failed. Please check your admin credentials.';
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        msg = 'Invalid email or password. Access denied.';
      } else if (code === 'auth/operation-not-allowed' || code === 'auth/network-request-failed') {
        msg = 'Admin sign-in is unavailable right now. Please check your connection and try again in a few minutes.';
      } else if (code === 'auth/too-many-requests') {
        msg = 'Too many failed login attempts. Please wait a few minutes.';
      } else if (err instanceof Error && err.message && !code) {
        msg = err.message;
      }
      setAuthError(msg);
      toast.error(msg);
    } finally {
      formSignInRef.current = false;
      setSubmitting(false);
    }
  };

  // Mid-session auth failure (expired/invalid session cookie, or the admin was
  // suspended). Drop straight back to the admin sign-in form with a clear
  // message instead of leaving a dead console. Ref-guarded so concurrent
  // failing calls only trigger one teardown.
  const sessionLostRef = useRef(false);
  const handleSessionLost = useCallback(
    async (message: string) => {
      if (sessionLostRef.current) return;
      sessionLostRef.current = true;
      try {
        await signOut(getPanelAuth('admin', adminSlot)).catch(() => {});
        clearLocalData('admin', { slot: adminSlot });
      } catch {
        /* best-effort */
      }
      setTabExpectedUid('admin', null);
      setCurrentUser(null);
      setIsAdmin(false);
      setMe(null);
      setAuthError(message);
    },
    [adminSlot]
  );

  // Any admin API call that comes back 401 (session gone) or 403
  // ADMIN_SUSPENDED tears down to the sign-in form. Admin has no separate login
  // route (the form renders in place on every /admin page), so this is handled
  // here rather than by useSessionExpiryRedirect.
  useEffect(() => {
    const unregister = addResponseInterceptor(async (res) => {
      if (res.ok) {
        sessionLostRef.current = false; // a good call means we're healthy again
        return;
      }
      if (res.status !== 401 && res.status !== 403) return;
      let code: string | undefined;
      try {
        code = (await res.clone().json())?.code;
      } catch {
        /* no/!json body */
      }
      if (res.status === 401) {
        handleSessionLost('Your admin session has ended. Please sign in again.');
      } else if (code === 'ADMIN_SUSPENDED') {
        handleSessionLost('This admin account has been suspended. Contact a super admin.');
      }
    });
    return unregister;
  }, [handleSessionLost]);

  const handleAdminLogout = async () => {
    try {
      // Always name the panel AND slot explicitly: left to the fetch
      // interceptor, a stored slot of another panel could be attached and the
      // server would revoke a different account than the one shown.
      await fetch(`/api/auth/session?panel=admin&slot=${adminSlot}`, {
        method: 'DELETE',
        headers: { 'X-PGPass-Panel': 'admin', 'X-PGPass-Slot': String(adminSlot) },
      });
      await signOut(getPanelAuth('admin', adminSlot));
      clearLocalData('admin', { slot: adminSlot });
      clearTabSlot('admin');
      setTabExpectedUid('admin', null);
      setCurrentUser(null);
      setIsAdmin(false);
      setMe(null);
      setNavCounts({});
      setEmail('');
      setPassword('');
      toast.success('Admin session ended');
    } catch {
      toast.error('Error signing out');
    }
  };

  const handleOpenAnotherAdmin = () => {
    setProfileOpen(false);
    const nextSlot = pickNextFreeSlot('admin');
    if (nextSlot === null) {
      toast.error('Up to 4 admin accounts can stay signed in at once in this browser.');
      return;
    }
    window.open(withSlotParam(adminHref('/'), nextSlot), '_blank');
  };

  const handleNotAdminBannerSignOut = async () => {
    if (currentUser && !isAdmin) {
      await handleAdminLogout();
      return;
    }
    // The banner's non-admin account is the OWNER session in slot 0 (that's the
    // one the auth listener checked) — target exactly that panel + slot, never
    // whichever owner slot this tab happens to have stored.
    try {
      await fetch('/api/auth/session?panel=owner&slot=0', {
        method: 'DELETE',
        headers: { 'X-PGPass-Panel': 'owner', 'X-PGPass-Slot': '0' },
      });
      await signOut(getPanelAuth('owner', 0));
      clearLocalData('owner', { slot: 0 });
      setNonAdminSignedIn(false);
      toast.success('Signed out of non-admin account');
    } catch {
      toast.error('Error signing out');
    }
  };

  const setNavCount = useCallback((id: AdminSection, count: number | undefined) => {
    setNavCounts((prev) => (prev[id] === count ? prev : { ...prev, [id]: count }));
  }, []);

  const isSuper = me?.adminRole === 'super';
  const can = useCallback(
    (perm: AdminPermission) => me?.adminRole === 'super' || !!me?.permissions.includes(perm),
    [me]
  );
  const roleLabel = isSuper ? 'Super admin' : me?.adminRole === 'staff' ? 'Staff admin' : 'Admin';

  // Nav badges (pending upgrades, error logs) on FIRST load — previously they
  // stayed empty until the admin happened to open those pages. Best-effort,
  // only for permissions this admin holds; pages refresh them when visited.
  const meUid = me ? (currentUser?.uid ?? null) : null;
  useEffect(() => {
    if (!meUid) return;
    let active = true;
    if (can('subscriptions.manage')) {
      apiGet<{ requests?: { status?: string }[] }>('/api/admin/subscriptions')
        .then((r) => {
          if (active) setNavCount('upgrades', (r.requests || []).filter((x) => x.status === 'pending').length);
        })
        .catch(() => {});
    }
    if (can('logs.view')) {
      apiGet<{ logs?: { level?: string }[] }>('/api/admin/logs?level=error&limit=100')
        .then((r) => {
          if (active) setNavCount('logs', (r.logs || []).filter((l) => l.level === 'error').length);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [meUid, can, setNavCount]);

  const ctx = useMemo<AdminContextValue | null>(
    () =>
      currentUser && me
        ? { user: currentUser, me, isSuper, can, roleLabel, search, setSearch, navCounts, setNavCount }
        : null,
    [currentUser, me, isSuper, can, roleLabel, search, navCounts, setNavCount]
  );

  // Also while a signed-in user's admin claim is still being verified (outside
  // the form, e.g. after a reload) — show the checking state, never the form
  // with a premature "not an admin" banner.
  if (isInitializing || (claimChecking && !submitting && !isAdmin)) {
    return (
      <div className="theme-admin">
        <AuthLoader title="Checking admin credentials…" subtitle="PG-Pass Admin" />
      </div>
    );
  }

  // ---------------- AUTHENTICATION GATE (STRICT ADMIN-CLAIM ONLY) ----------------
  // Signed-out visitors AND signed-in non-admins (e.g. an owner who typed /admin)
  // get the admin sign-in form; the latter with an explicit "not authorized" banner.
  if (!currentUser || !isAdmin) {
    // Only once verification is DONE: during a form sign-in (or a claim check)
    // the user exists before their admin claim is known.
    const verifying = submitting || claimChecking;
    const signedInButNotAdmin = !verifying && ((!!currentUser && !isAdmin) || nonAdminSignedIn);
    return (
      <AdminLogin
        email={email}
        password={password}
        authError={authError}
        submitting={submitting}
        signedInButNotAdmin={signedInButNotAdmin}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onSubmit={handleAuthSubmit}
        onLogout={handleNotAdminBannerSignOut}
      />
    );
  }

  // ---------------- AUTHENTICATED ADMIN CONSOLE ----------------
  const navItems = adminNavFor(me, navCounts);
  // Phone bottom bar data — the owner panel's structure.
  const toTab = (n: (typeof navItems)[number]): TabItem => ({
    href: adminHref(n.path),
    label: n.short,
    icon: n.icon,
    icon3d: ADMIN_TILE[n.id].icon3d,
    tint: ADMIN_TILE[n.id].tint,
    exact: n.id === 'overview',
    badge: n.count,
  });
  const PRIMARY_IDS: AdminSection[] = ['overview', 'pgs', 'residents'];
  const phoneTabs = navItems.filter((n) => PRIMARY_IDS.includes(n.id)).map(toTab);
  const moreItems = navItems.filter((n) => !PRIMARY_IDS.includes(n.id)).map(toTab);
  const QUICK_IDS: AdminSection[] = ['pgs', 'residents', 'upgrades', 'support', 'logs', 'admins'];
  const quickItems = navItems.filter((n) => QUICK_IDS.includes(n.id)).map(toTab);
  const activeNav = navItems.find((t) => t.id === section);
  const showHeaderTitle = !!activeNav && section !== 'overview';

  const adminName = currentUser.displayName?.trim() || '';
  const avatarName = adminName || currentUser.email || 'Admin';
  const adminDisplayName = adminName || roleLabel;

  // Header bell → the owner support inbox (or the error logs without support access).
  const bellTarget: AdminSection | null = can(ADMIN_PERMISSIONS.SUPPORT_MANAGE)
    ? 'support'
    : can(ADMIN_PERMISSIONS.LOGS_VIEW)
      ? 'logs'
      : null;
  const bellCount = bellTarget === 'logs' ? navCounts.logs || 0 : 0;
  const canSearchPgs = can(ADMIN_PERMISSIONS.PLATFORM_VIEW);

  return (
    <div className="theme-admin min-h-screen text-ink flex flex-col md:flex-row">
      <IdleLogout role="admin" slot={adminSlot} redirectTo={isPathBasedAdmin() ? '/admin' : '/'} />

      {/* Desktop floating frosted sidebar */}
      <AdminSidebar
        items={navItems}
        active={section}
        roleLabel={roleLabel}
        onLogout={handleAdminLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
      />

      <div className="min-w-0 flex-1 flex flex-col">
        {/* Sticky top bar: transparent at top, frosted glass while scrolling */}
        <header
          className={`sticky top-0 z-30 transition-all duration-200 ${
            headerScrolled
              ? 'bg-white/80 backdrop-blur-md shadow-[0_10px_28px_-16px_rgba(70,40,160,0.28)]'
              : 'border-b border-transparent bg-transparent shadow-none'
          }`}
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-3 px-4 py-2.5 sm:px-6 md:py-3 lg:px-8">
            {/* Mobile title / logo */}
            <div className="flex min-w-0 items-center md:hidden">
              {showHeaderTitle && activeNav ? (
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[image:var(--grad-brand-soft)] text-brand-700">
                    <activeNav.icon className="h-5 w-5" strokeWidth={2.1} />
                  </span>
                  <span className="truncate text-[18px] font-extrabold leading-tight tracking-[-0.02em] text-ink">
                    {activeNav.label}
                  </span>
                </span>
              ) : (
                <Link href={adminHref('/')} aria-label="PGPass Admin Dashboard">
                  <Logo size={32} />
                </Link>
              )}
            </div>

            {/* Desktop global search pill (filters the PG directory; Enter opens it) */}
            <div className="hidden md:flex flex-1 max-w-[380px] items-center">
              {canSearchPgs && (
                <div className="relative w-full">
                  <Search
                    className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-400"
                    aria-hidden="true"
                  />
                  <input
                    ref={topSearchRef}
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && section !== 'pgs') router.push(adminHref('/pgs'));
                    }}
                    placeholder="Search PGs... (e.g. PG, owner, phone)"
                    aria-label="Global admin search"
                    className="h-10 w-full rounded-full bg-white/85 pl-10 pr-12 text-[12.5px] font-medium text-ink placeholder:text-faint shadow-[0_8px_20px_-14px_rgba(70,40,160,0.4)] transition-all focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:shadow-[0_0_0_4px_rgba(123,63,242,0.12)]"
                  />
                  <kbd
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-lg bg-lilac px-1.5 py-0.5 text-[10.5px] font-bold text-muted"
                  >
                    ⌘K
                  </kbd>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {bellTarget && (
                <Link
                  href={adminHref(bellTarget === 'support' ? '/support' : '/logs')}
                  aria-label={
                    bellTarget === 'support'
                      ? 'Owner support messages'
                      : bellCount > 0
                        ? `System error logs (${bellCount} errors)`
                        : 'System error logs'
                  }
                  className="relative grid h-10 w-10 place-items-center rounded-full bg-white/90 text-ink shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)] press"
                >
                  <Bell className="h-[18px] w-[18px]" strokeWidth={2.1} />
                  {bellCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-[image:var(--grad-brand)] px-1 text-[10.5px] font-bold text-white ring-2 ring-white font-mono-numbers"
                    >
                      {bellCount}
                    </span>
                  )}
                </Link>
              )}
              <div ref={profileMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileOpen((v) => !v)}
                  aria-label="Open admin account menu"
                  aria-haspopup="menu"
                  aria-expanded={profileOpen}
                  className="flex min-h-10 items-center gap-2 rounded-full px-1.5 py-1 transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/35 press"
                >
                  <Avatar name={avatarName} size="md" />
                  <span className="hidden min-w-0 text-left lg:block">
                    <span className="block max-w-[180px] truncate text-[13px] font-bold leading-tight text-ink">{adminDisplayName}</span>
                    <span className="block max-w-[180px] truncate text-[11px] font-medium leading-tight text-muted">{currentUser.email}</span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-ink-2 transition-transform duration-150 ${profileOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>

                {profileOpen && (
                  <div
                    role="menu"
                    aria-label="Admin account"
                    className="app-card absolute right-0 top-full z-40 mt-2 w-64 rounded-[22px] bg-white/95 p-3 shadow-[0_20px_44px_-16px_rgba(55,30,130,0.35)] backdrop-blur-xl animate-pop"
                  >
                    <div className="flex items-center gap-2.5 border-b border-line px-1 pb-2.5">
                      <Avatar name={avatarName} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-extrabold text-ink">{adminDisplayName}</div>
                        <div className="truncate text-[11.5px] font-medium text-muted">{currentUser.email}</div>
                      </div>
                    </div>
                    <div className="my-2 flex items-center justify-between rounded-xl bg-lilac px-2.5 py-2 text-xs">
                      <span className="font-semibold text-ink-2">Access level</span>
                      <Badge variant="brand">{roleLabel}</Badge>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleOpenAnotherAdmin}
                      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-bold text-ink transition-colors hover:bg-lilac press"
                    >
                      <UserPlus className="h-4 w-4 text-brand-600" aria-hidden="true" />
                      <span>Sign in another admin</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        handleAdminLogout();
                      }}
                      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-bold text-danger-ink transition-colors hover:bg-danger-bg press"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Main content — bottom padding on phones clears the fixed bottom nav + FAB. */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 pt-2 pb-[calc(8rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-2 md:pb-12 lg:px-8">
          <div key={pathname} className="animate-fade-up space-y-4">
            {meError ? (
              <LoadError title="Couldn't open the admin console" message={meError} onRetry={() => void loadMe()} />
            ) : !ctx ? (
              <div className="space-y-4" aria-busy="true" aria-label="Loading admin console">
                <StatGridSkeleton count={4} />
                <ListSkeleton rows={4} />
              </div>
            ) : (
              <AdminContext.Provider value={ctx}>
                <NavPendingContent>{children}</NavPendingContent>
              </AdminContext.Provider>
            )}
          </div>
        </main>
      </div>

      {/* Phone bottom navigation */}
      {navItems.length > 0 && (
        // SAME phone bottom bar as the owner panel: first tab = Dashboard,
        // centre (+) = quick actions, "More" = the identical Menu sheet.
        <BottomTabBar
          primary={phoneTabs}
          center={quickItems.length ? { label: 'Quick Actions', icon: Plus, items: quickItems } : undefined}
          more={moreItems}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleOpenAnotherAdmin}
                className="flex items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white py-3 text-sm font-bold text-brand-700 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] press"
              >
                <UserPlus className="h-4 w-4" />
                <span>Another admin</span>
              </button>
              <button
                type="button"
                onClick={handleAdminLogout}
                className="flex items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white py-3 text-sm font-bold text-ink-2 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] transition-colors hover:bg-danger-bg hover:text-danger-ink press"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign Out</span>
              </button>
            </div>
          }
        />
      )}
    </div>
  );
}
