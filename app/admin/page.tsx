'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LogOut,
  Bug,
  RefreshCw,
  MessageSquare,
  ShieldCheck,
  Bell,
  ChevronDown,
  LayoutGrid,
  CreditCard,
  CheckCircle2,
  Globe,
  Zap,
  Check,
  Search,
  UserPlus,
} from 'lucide-react';
import { AdminSupportPanel } from '@/components/support/AdminSupportPanel';
import { AdminPgFeatures } from '@/components/admin/AdminPgFeatures';
import { AdminPgManage } from '@/components/admin/AdminPgManage';
import { AdminUsersPanel } from '@/components/admin/AdminUsersPanel';
import { IdleLogout } from '@/components/auth/IdleLogout';
import { clearLocalData } from '@/lib/client/localData';
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  getIdTokenResult,
  User,
} from 'firebase/auth';
import { getPanelAuth, getStagingLoginAuth } from '@/lib/firebase';
import type { PanelSlot } from '@/lib/constants/limits';
import {
  clearTabSlot,
  getTabSlot,
  installPanelFetchInterceptor,
  pickNextFreeSlot,
  setTabSlot,
  syncSlotQueryParam,
  withSlotParam,
} from '@/lib/client/tabSession';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/input';
import { Dropdown } from '@/components/ui/dropdown';
import { Drawer } from '@/components/ui/drawer';
import { formatCurrency, errorMessage, readApiError } from '@/lib/utils';
import { validateEmail, validatePassword } from '@/lib/security';
import { apiGet, apiPost, apiPatch, addResponseInterceptor } from '@/lib/client/api';
import type { SubscriptionRequest } from '@/types';
import { config } from '@/lib/config';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { StatGridSkeleton, ListSkeleton } from '@/components/ui/skeletons';
import { DataTable, Column } from '@/components/ui/data-table';
import {
  PageHeader,
  QuickActionGrid,
  SectionCard,
  SectionHeader,
  ActivityRow,
  ArrowDot,
  InfoBanner,
  KeyValue,
  type QuickAction,
} from '@/components/ui/dashboard-kit';
import { Logo } from '@/components/brand/Logo';
import { Illustration } from '@/components/brand/Illustration';
import { useScrolled } from '@/hooks/useScrolled';
import { AuthLoader } from '@/components/brand/AuthShell';
import { Icon3D, IconBubble, IconTile } from '@/components/brand/Icon3D';
import { Tenant } from '@/types';
import toast from 'react-hot-toast';
import { copyText } from '@/lib/client/clipboard';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  type SystemLog,
  type AdminTab,
  type PlatformStats,
  type AdminTabDef,
  BED_STATUS_STYLE,
  fmtCount,
} from '@/components/admin/adminTypes';
import { AdminBottomNav } from '@/components/admin/AdminBottomNav';
import { AdminSidebar } from '@/components/admin/AdminSidebar';
import { AdminAnalyticsCard } from '@/components/admin/AdminAnalyticsCard';
import { CopyLinkButton } from '@/components/admin/AdminMisc';
import { AdminLogin } from '@/components/admin/AdminLogin';

export default function SuperAdminPortalPage() {
  const [adminSlot, setAdminSlot] = useState<PanelSlot>(0);
  const [slotReady, setSlotReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  // Verified super-admin status from the Firebase custom claim `{ admin: true }`.
  // A signed-in Firebase user is NOT an admin until this is confirmed, so we
  // never render the console (and never fire the admin APIs that would 403) for
  // a non-admin account.
  const [isAdmin, setIsAdmin] = useState(false);
  // Set only when admin auth is signed out AND owner auth holds a non-admin
  // account — lets an owner who navigates to `/admin` see "Not an admin account"
  // without ever letting owner logins disturb an active admin session.
  const [nonAdminSignedIn, setNonAdminSignedIn] = useState(false);

  // Sign In states only (no public registration for security)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Platform Telemetry Data
  const [loadingStats, setLoadingStats] = useState(false);
  // True while handleAuthSubmit is signing in. Firebase fires onAuthStateChanged
  // DURING signInWithEmailAndPassword — before POST /api/auth/session has set the
  // session cookie — so the listener must not load admin data then (it 401s).
  // The form handler loads it once the session exists (R-A1).
  const formSignInRef = useRef(false);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPgId, setSelectedPgId] = useState<string | null>(null);

  // Tab State
  const [activeTab, setActiveTab] = useState<AdminTab>('telemetry');
  const [askConfirm, confirmDialogEl] = useConfirm();
  // Current admin's own tier + permissions (gates which tabs show).
  const [me, setMe] = useState<{ adminRole?: 'super' | 'staff'; permissions: string[] } | null>(null);
  const [upgradeRequests, setUpgradeRequests] = useState<SubscriptionRequest[]>([]);
  const [loadingUpgrades, setLoadingUpgrades] = useState(false);

  // System & Error Logs State
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logFilter, setLogFilter] = useState<string>('all');
  const [selectedLogForDetails, setSelectedLogForDetails] = useState<SystemLog | null>(null);

  // Account menu (avatar popover) — UI only.
  const [profileOpen, setProfileOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Desktop sidebar collapse (persisted, SSR-safe).
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const topSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('pgpass_admin_sidebar_collapsed') === '1';
      if (saved) queueMicrotask(() => setSidebarCollapsed(true));
    } catch {
      /* ignore */
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        topSearchRef.current?.focus();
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

  // Header goes transparent at the top of the page, solid on scroll (matches the
  // owner/resident global header). Called unconditionally before any early return.
  const headerScrolled = useScrolled(8);

  const loadLogs = async (level = logFilter) => {
    setLoadingLogs(true);
    try {
      const data = await apiGet<{ logs?: typeof systemLogs }>(`/api/admin/logs?level=${level}&limit=100`);
      setSystemLogs(data.logs || []);
    } catch (e) {
      console.error('Error fetching logs:', e);
      toast.error('Failed to load system error logs');
    } finally {
      setLoadingLogs(false);
    }
  };

  const loadUpgrades = async () => {
    setLoadingUpgrades(true);
    try {
      const data = await apiGet<{ requests?: typeof upgradeRequests }>('/api/admin/subscriptions');
      setUpgradeRequests(data.requests || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingUpgrades(false);
    }
  };

  const handleApproveUpgrade = async (requestId: string) => {
    try {
      await apiPost('/api/admin/subscriptions', { requestId, action: 'approve' });
      toast.success('Subscription plan upgraded successfully');
      await loadUpgrades();
      await loadPlatformData();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not approve upgrade'));
    }
  };

  const handleToggleAccountStatus = async (ownerId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'suspended' ? 'active' : 'suspended';
    const ok = await askConfirm({
      title: newStatus === 'suspended' ? 'Suspend this account?' : 'Reactivate this account?',
      message:
        newStatus === 'suspended'
          ? 'The owner and their staff will be signed out and blocked until reactivated.'
          : 'The owner will be able to sign in and use PGPass again.',
      confirmLabel: newStatus === 'suspended' ? 'Suspend' : 'Reactivate',
      tone: newStatus === 'suspended' ? 'danger' : 'default',
    });
    if (!ok) return;

    try {
      await apiPatch('/api/admin/accounts', { ownerId, accountStatus: newStatus });
      toast.success(`Account status set to ${newStatus}`);
      await loadPlatformData();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Failed to update account status'));
    }
  };

  // Load the signed-in admin's own tier + permissions (ungated endpoint) so the
  // console knows which tabs to show. A staff admin without `platform.view`
  // still gets a usable console scoped to what they CAN do.
  const loadMe = useCallback(async () => {
    try {
      const data = await apiGet<{ adminRole?: 'super' | 'staff'; permissions?: string[] }>('/api/admin/me');
      const meData = { adminRole: data.adminRole, permissions: data.permissions || [] };
      setMe(meData);
      // Land on a tab the admin can actually see.
      const can = (p: string) => meData.adminRole === 'super' || meData.permissions.includes(p);
      if (can('platform.view')) setActiveTab('telemetry');
      else if (can('subscriptions.manage')) setActiveTab('upgrades');
      else if (can('support.manage')) setActiveTab('support');
      else if (can('logs.view')) setActiveTab('logs');
      else if (meData.adminRole === 'super') setActiveTab('admins');
    } catch {
      /* non-fatal; tabs just fall back to defaults */
    }
  }, []);

  // Declared BEFORE the auth effect + handlers that call it (the compiler flags
  // use-before-declare on a const arrow). useCallback keeps it stable so the
  // mount-once auth subscription doesn't need to re-run when it changes.
  const loadPlatformData = useCallback(async () => {
    setLoadingStats(true);
    try {
      const data = await apiGet<PlatformStats>('/api/admin/overview');
      setStats(data);
      if (data.allPgs.length > 0 && !selectedPgId) {
        setSelectedPgId(data.allPgs[0].owner.id);
      }
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Failed to load platform telemetry'));
    } finally {
      setLoadingStats(false);
    }
  }, [selectedPgId]);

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
        if (admin && formInFlight) {
          setNonAdminSignedIn(false);
          setTabSlot('admin', adminSlot);
          syncSlotQueryParam(adminSlot);
          // Form sign-in in progress: show the loading state (not the error
          // banner) until handleAuthSubmit has the session cookie and loads —
          // unless the handler already finished (then it has loaded).
          if (formSignInRef.current) setLoadingStats(true);
        } else if (admin) {
          setNonAdminSignedIn(false);
          setTabSlot('admin', adminSlot);
          syncSlotQueryParam(adminSlot);
          await loadMe();
          await loadPlatformData();
        } else {
          setStats(null);
        }
        setIsInitializing(false);
      } else {
        hasAdminSession = false;
        adminResolved = true;
        setIsAdmin(false);
        setStats(null);
        maybeFinishInit();
      }
    });

    return () => {
      active = false;
      unsubAdmin();
      unsubOwner();
    };
    // `loadPlatformData` is stable (useCallback); re-subscribe only when active admin slot changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotReady, adminSlot]);

  // Load the next page of PGs (cursor pagination) and append to the directory.
  const loadMorePgs = async () => {
    if (!stats?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const data = await apiGet<PlatformStats>(`/api/admin/overview?cursor=${encodeURIComponent(stats.nextCursor)}`);
      setStats((prev) =>
        prev
          ? { ...data, allPgs: [...prev.allPgs, ...data.allPgs] }
          : data
      );
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not load more PGs'));
    } finally {
      setLoadingMore(false);
    }
  };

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
    const authInstance =
      candidateSlot !== null
        ? getPanelAuth('admin', candidateSlot)
        : getStagingLoginAuth();
    try {
      const userCredential = await signInWithEmailAndPassword(authInstance, ev.cleaned, password);

      // Verify the super-admin custom claim BEFORE establishing a session. A
      // valid Firebase login is not enough — only accounts bootstrapped with
      // `{ admin: true }` may enter the console. This is what stops ordinary
      // owner credentials from reaching the admin panel.
      const token = await getIdTokenResult(userCredential.user, true);
      if (token.claims.admin !== true) {
        await signOut(authInstance).catch(() => {});
        setIsAdmin(false);
        throw new Error(
          'This account is not an authorized administrator. Admin access is restricted to provisioned admin accounts.'
        );
      }

      const idToken = token.token;
      // `mode: 'login'` is required: the session route treats a missing mode as
      // a background refresh, which (correctly) refuses to mint a session when
      // the browser has no session id yet — so admin sign-in always failed.
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PGPass-Panel': 'admin',
        },
        body: JSON.stringify({ idToken, mode: 'login', slot: candidateSlot ?? undefined }),
      });
      if (!res.ok) {
        await signOut(authInstance).catch(() => {});
        throw new Error(await readApiError(res, 'Could not start a secure admin session. Please try again.'));
      }
      const data = await res.json().catch(() => ({}));
      const assignedSlot: PanelSlot =
        typeof data.slot === 'number' ? (data.slot as PanelSlot) : (candidateSlot ?? 0);

      const targetAuth = getPanelAuth('admin', assignedSlot);
      let finalUser = userCredential.user;
      if (targetAuth !== authInstance) {
        if (targetAuth.currentUser?.uid !== userCredential.user.uid) {
          const synced = await signInWithEmailAndPassword(targetAuth, ev.cleaned, password).catch(
            () => null
          );
          if (synced) finalUser = synced.user;
        } else if (targetAuth.currentUser) {
          finalUser = targetAuth.currentUser;
        }
        await signOut(authInstance).catch(() => {});
      }

      setTabSlot('admin', assignedSlot);
      syncSlotQueryParam(assignedSlot);
      setAdminSlot(assignedSlot);
      setCurrentUser(finalUser);
      setIsAdmin(true);
      toast.success('Admin authenticated successfully');
      // The session cookie now exists — load the console exactly once here
      // (the auth listener skipped it while the sign-in was in flight).
      formSignInRef.current = false;
      await loadMe();
      await loadPlatformData();
    } catch (err: unknown) {
      console.error(err);
      const code =
        err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : '';
      let msg = 'Authentication failed. Please check your admin credentials.';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        msg = 'Invalid email or password. Access denied.';
      } else if (code === 'auth/operation-not-allowed') {
        msg = 'Email/Password sign-in is not enabled in Firebase Console. Please enable it in Authentication -> Sign-in method.';
      } else if (code === 'auth/too-many-requests') {
        msg = 'Too many failed login attempts. Please wait a few minutes.';
      } else if (err instanceof Error && err.message) {
        msg = err.message;
      }
      setAuthError(msg);
      toast.error(msg);
      setLoadingStats(false);
    } finally {
      formSignInRef.current = false;
      setSubmitting(false);
    }
  };

  // Mid-session auth failure (expired/invalid session cookie, or the admin was
  // suspended). Drop straight back to the admin sign-in form with a clear
  // message instead of leaving a dead console flashing "Failed to load" toasts.
  // Ref-guarded so concurrent failing calls only trigger one teardown.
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
      setCurrentUser(null);
      setIsAdmin(false);
      setStats(null);
      setAuthError(message);
    },
    [adminSlot]
  );

  // Wire the client API layer: any admin API call that comes back 401 (session
  // gone) or 403 ADMIN_SUSPENDED tears down to the login form. Admin has no
  // separate login route (the form lives at /admin), so unlike owner/resident it
  // can't be handled by useSessionExpiryRedirect — it's handled in-page here.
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
      await fetch(`/api/auth/session?panel=admin&slot=${adminSlot}`, {
        method: 'DELETE',
        headers: {
          'X-PGPass-Panel': 'admin',
          'X-PGPass-Slot': String(adminSlot),
        },
      });
      await signOut(getPanelAuth('admin', adminSlot));
      clearLocalData('admin', { slot: adminSlot });
      clearTabSlot('admin');
      setCurrentUser(null);
      setIsAdmin(false);
      setStats(null);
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
    window.open(withSlotParam('/admin', nextSlot), '_blank');
  };

  const handleNotAdminBannerSignOut = async () => {
    if (currentUser && !isAdmin) {
      await handleAdminLogout();
      return;
    }
    try {
      await fetch('/api/auth/session?panel=owner', {
        method: 'DELETE',
        headers: { 'X-PGPass-Panel': 'owner' },
      });
      await signOut(getPanelAuth('owner'));
      clearLocalData('owner');
      setNonAdminSignedIn(false);
      toast.success('Signed out of non-admin account');
    } catch {
      toast.error('Error signing out');
    }
  };

  const handleCopyLink = (token?: string) => {
    if (!token) return;
    const baseUrl = typeof window !== 'undefined' ? window.location.origin : config.app.url;
    void copyText(`${baseUrl}/t/${token}`).then((ok) =>
      ok ? toast.success('Resident link copied') : toast.error('Could not copy — long-press or select the text to copy it manually')
    );
  };

  const maskPhone = (phone: string) => {
    if (!phone) return '••••';
    const clean = phone.replace(/\D/g, '');
    if (clean.length < 4) return '••••';
    return `•••${clean.slice(-4)}`;
  };

  if (isInitializing) {
    return (
      <div className="theme-admin">
        <AuthLoader title="Checking admin credentials…" subtitle="PG-Pass Admin" />
      </div>
    );
  }

  // ---------------- AUTHENTICATION GATE (STRICT ADMIN-CLAIM ONLY) ----------------
  // Show the admin login form for signed-out visitors AND for signed-in users
  // who are not verified admins (e.g. an owner who typed /admin). The latter get
  // an explicit "not authorized" banner instead of a broken, 403-ing console.
  if (!currentUser || !isAdmin) {
    const signedInButNotAdmin = (!!currentUser && !isAdmin) || nonAdminSignedIn;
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

  // ---------------- AUTHENTICATED ADMIN DASHBOARD ----------------
  const allPgs = stats?.allPgs || [];
  const filteredPgs = allPgs.filter((pg) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    // Null-safe: an owner doc can predate onboarding (no pgName/name/phone).
    return [pg.owner.pgName, pg.owner.name, pg.owner.phone, pg.owner.email, pg.setupPending ? 'setup pending' : '']
      .some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
  });
  const pgTitle = (pg: { owner: { pgName?: string }; setupPending?: boolean }) =>
    pg.owner.pgName?.trim() || 'Setup pending';

  const selectedPg = allPgs.find((p) => p.owner.id === selectedPgId) || allPgs[0];

  const residentColumns: Column<Tenant>[] = [
    {
      key: 'name',
      header: 'Resident',
      sortable: true,
      render: (t) => <span className="font-bold text-ink">{t.name}</span>,
    },
    {
      key: 'phone',
      header: 'Masked Phone',
      render: (t) => <span className="text-muted font-mono-numbers">+91 {maskPhone(t.phone)}</span>,
    },
    {
      key: 'bedLabel',
      header: 'Unit',
      sortable: true,
      render: (t) => <Badge variant="brand">{t.bedLabel || 'Bed'}</Badge>,
    },
    {
      key: 'monthlyRent',
      header: 'Monthly Rent',
      sortable: true,
      align: 'right',
      render: (t) => <span className="font-bold text-ink font-mono-numbers">{formatCurrency(t.monthlyRent || 0)}</span>,
    },
    {
      key: 'token',
      header: 'Portal Link',
      align: 'center',
      render: (t) => <CopyLinkButton onClick={() => handleCopyLink(t.token)} disabled={!t.token} className="h-9" />,
    },
  ];

  // A super admin sees everything; a staff admin sees only what they're granted.
  const can = (perm: string) => me?.adminRole === 'super' || !!me?.permissions.includes(perm);

  // Switching tabs: upgrades + logs refresh their data on open (unchanged behaviour).
  const selectTab = (id: AdminTab) => {
    setActiveTab(id);
    if (id === 'upgrades') loadUpgrades();
    else if (id === 'logs') loadLogs();
  };

  // Navigation-driven tab switches (bottom nav, pill tabs, bell, quick actions)
  // also bring the new section into view from the top.
  const goToTab = (id: AdminTab) => {
    selectTab(id);
    window.scrollTo({ top: 0 });
  };

  const errorLogCount = systemLogs.filter((l) => l.level === 'error').length;

  // Tabs are gated by the signed-in admin's permissions (super sees all).
  const tabDefs: AdminTabDef[] = [];
  if (can('platform.view')) tabDefs.push({ id: 'telemetry', label: 'Dashboard', short: 'Dashboard', icon: LayoutGrid });
  if (can('subscriptions.manage'))
    tabDefs.push({
      id: 'upgrades',
      label: 'Upgrade Requests',
      short: 'Upgrades',
      icon: CreditCard,
      count: upgradeRequests.length > 0 ? upgradeRequests.length : undefined,
      countTone: 'brand',
    });
  if (can('logs.view'))
    tabDefs.push({
      id: 'logs',
      label: 'System Logs',
      short: 'Logs',
      icon: Bug,
      count: errorLogCount > 0 ? errorLogCount : undefined,
      countTone: 'danger',
    });
  if (can('support.manage')) tabDefs.push({ id: 'support', label: 'Owner Support', short: 'Support', icon: MessageSquare });
  if (me?.adminRole === 'super') tabDefs.push({ id: 'admins', label: 'Admins', short: 'Admins', icon: ShieldCheck });

  // Identity (Firebase user) for the greeting + avatar.
  const adminName = currentUser.displayName?.trim() || '';
  const avatarName = adminName || currentUser.email || 'Admin';
  const roleLabel = me?.adminRole === 'super' ? 'Super admin' : me?.adminRole === 'staff' ? 'Staff admin' : 'Admin';
  const heroRoleTitle = me?.adminRole === 'staff' ? 'Staff Admin!' : 'Super Admin!';
  const adminDisplayName = adminName || roleLabel;

  // Platform analytics — derived only from the overview already loaded.
  const totalBeds = stats?.platformTotalBeds || 0;
  const totalResidents = stats?.platformTotalResidents || 0;
  const occupancyPct = totalBeds > 0 ? Math.round((totalResidents / totalBeds) * 100) : 0;
  const loadedCollected = allPgs.reduce((acc, p) => acc + (p.totalCollected || 0), 0);
  const loadedPending = allPgs.reduce((acc, p) => acc + (p.totalPending || 0), 0);
  const setupPendingCount = allPgs.filter((p) => p.setupPending).length;
  const suspendedCount = allPgs.filter((p) => p.owner.accountStatus === 'suspended').length;

  const scrollToDirectory = () => {
    selectTab('telemetry');
    requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById('pg-directory')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
  };

  const quickActions: QuickAction[] = [];
  if (can('platform.view')) quickActions.push({ label: 'Manage PGs', icon: 'building', tint: 'violet', onClick: scrollToDirectory });
  if (can('subscriptions.manage')) quickActions.push({ label: 'Upgrade Requests', icon: 'rupee', tint: 'mint', onClick: () => goToTab('upgrades') });
  if (can('support.manage')) quickActions.push({ label: 'Owner Support', icon: 'bell-purple', tint: 'peach', onClick: () => goToTab('support') });
  if (can('logs.view')) quickActions.push({ label: 'System Logs', icon: 'report', tint: 'indigo', onClick: () => goToTab('logs') });
  if (me?.adminRole === 'super') quickActions.push({ label: 'Manage Admins', icon: 'staff', tint: 'sky', onClick: () => goToTab('admins') });
  quickActions.push({ label: 'Refresh Data', icon: 'chart', tint: 'violet', onClick: () => void loadPlatformData() });
  const qaCount = quickActions.length;
  const qaColumns: 2 | 3 | 4 | 5 = qaCount >= 5 || qaCount === 3 ? 3 : 2;

  // Header bell → the owner support inbox (or the error logs for admins without support access).
  const bellTarget: AdminTab | null = can('support.manage') ? 'support' : can('logs.view') ? 'logs' : null;
  const bellCount = bellTarget === 'logs' ? errorLogCount : 0;

  // The mobile header shows the PGPass logo on Dashboard, and the active tab's icon + label on inner tabs.
  const activeTabDef = tabDefs.find((t) => t.id === activeTab);
  const showHeaderTitle = !!activeTabDef && activeTab !== 'telemetry';

  const bedCounts = selectedPg
    ? selectedPg.beds.reduce<Record<string, number>>((acc, b) => {
        const k = b.status in BED_STATUS_STYLE ? b.status : 'occupied';
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {})
    : {};

  // Tenant docs don't store rent — it lives on the tenant's bed. Attach it so
  // the resident list shows it and the "Monthly Rent" column can sort.
  const bedRentById = new Map((selectedPg?.beds ?? []).map((b) => [b.id, b.monthlyRent || 0]));
  const tenantsWithRent = (selectedPg?.tenants ?? []).map((t) => ({
    ...t,
    monthlyRent: t.monthlyRent ?? bedRentById.get(t.bedId) ?? 0,
  }));
  // Owners rarely have a single default rent (rent is set per sharing type on
  // beds), so fall back to the PG's bed rent range.
  const bedRents = (selectedPg?.beds ?? []).map((b) => b.monthlyRent || 0).filter((r) => r > 0);
  const rentMin = bedRents.length ? Math.min(...bedRents) : 0;
  const rentMax = bedRents.length ? Math.max(...bedRents) : 0;
  const ownerDefaultRent = selectedPg?.owner.monthlyRent || 0;
  const rentLabel = ownerDefaultRent ? 'Default rent' : 'Bed rent';
  const rentValue = ownerDefaultRent
    ? formatCurrency(ownerDefaultRent)
    : rentMin === rentMax
      ? formatCurrency(rentMin)
      : `${formatCurrency(rentMin)} – ${formatCurrency(rentMax)}`;

  return (
    <div className="theme-admin min-h-screen text-ink flex flex-col md:flex-row">
      <IdleLogout role="admin" slot={adminSlot} redirectTo="/admin" />

      {/* Desktop floating frosted sidebar (matches reference UI + OwnerShell) */}
      <AdminSidebar
        tabs={tabDefs}
        activeTab={activeTab}
        onSelectTab={goToTab}
        onScrollToDirectory={scrollToDirectory}
        roleLabel={roleLabel}
        onLogout={handleAdminLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
        showDirectoryItem={can('platform.view')}
        directoryCount={stats ? `${allPgs.length}${stats.nextCursor ? '+' : ''}` : undefined}
      />

      <div className="min-w-0 flex-1 flex flex-col">
        {/* Fixed/sticky top bar: transparent at top, frosted glass background while scrolling */}
        <header
          className={`sticky top-0 z-30 transition-all duration-200 ${
            headerScrolled
              ? 'border-b border-white/80 bg-white/80 backdrop-blur-md shadow-[0_10px_28px_-16px_rgba(70,40,160,0.28)]'
              : 'border-b border-transparent bg-transparent shadow-none'
          }`}
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6 md:py-3 lg:px-8">
            {/* Mobile title / logo */}
            <div className="flex min-w-0 items-center md:hidden">
              {showHeaderTitle && activeTabDef ? (
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[image:var(--grad-brand-soft)] text-brand-700">
                    <activeTabDef.icon className="h-5 w-5" strokeWidth={2.1} />
                  </span>
                  <span className="truncate text-[18px] font-extrabold leading-tight tracking-[-0.02em] text-ink">
                    {activeTabDef.label}
                  </span>
                </span>
              ) : (
                <Logo size={32} />
              )}
            </div>

            {/* Desktop global search pill (filters PG directory & jumps on Enter) */}
            <div className="hidden md:flex flex-1 max-w-[380px] items-center">
              <div className="relative w-full">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-400" aria-hidden="true" />
                <input
                  ref={topSearchRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') scrollToDirectory();
                  }}
                  placeholder="Search anything... (e.g. PG, owner, phone)"
                  aria-label="Global admin search"
                  className="h-10 w-full rounded-full border border-white bg-white/85 pl-10 pr-12 text-[12.5px] font-medium text-ink placeholder:text-faint shadow-[0_8px_20px_-14px_rgba(70,40,160,0.4)] transition-all focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:shadow-[0_0_0_4px_rgba(123,63,242,0.12)]"
                />
                <kbd
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-lg bg-lilac px-1.5 py-0.5 text-[10.5px] font-bold text-muted"
                >
                  ⌘K
                </kbd>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {bellTarget && (
                <button
                  type="button"
                  onClick={() => goToTab(bellTarget)}
                  aria-label={
                    bellTarget === 'support'
                      ? 'Owner support messages'
                      : bellCount > 0
                      ? `System error logs (${bellCount} errors)`
                      : 'System error logs'
                  }
                  className="relative grid h-10 w-10 place-items-center rounded-full border border-white bg-white/90 text-ink shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)] press"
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
                </button>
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
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-bold text-ink transition-colors hover:bg-lilac press"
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
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-bold text-danger-ink transition-colors hover:bg-danger-bg press"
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
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-2 pb-[calc(8rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-2 md:pb-12 lg:px-8">
        <div key={activeTab} className="animate-fade-up space-y-4">
          {activeTab === 'admins' ? (
            <>
              <PageHeader
                icon="staff"
                tint="indigo"
                title="Admins"
                subtitle="Add staff admins and control exactly what each one can access."
              />
              <AdminUsersPanel />
            </>
          ) : activeTab === 'support' ? (
            <>
              <PageHeader
                icon="bell-purple"
                tint="violet"
                title="Owner"
                highlight="Support"
                subtitle="Live conversations with PG owners — one thread per owner."
              />
              <AdminSupportPanel />
            </>
          ) : activeTab === 'upgrades' ? (
            <>
              <PageHeader
                icon="rupee"
                tint="mint"
                title="Pending SaaS"
                highlight="Upgrades"
                subtitle="Verify direct UPI UTR settlements and activate owner Growth / Pro quotas."
                actions={
                  <Button size="md" variant="outline" onClick={loadUpgrades} loading={loadingUpgrades}>
                    Refresh
                  </Button>
                }
              />

              {loadingUpgrades && upgradeRequests.length === 0 ? (
                <ListSkeleton rows={3} />
              ) : upgradeRequests.length === 0 ? (
                <div className="app-card">
                  <EmptyState
                    icon3d="check"
                    title="No pending upgrade requests"
                    description="All accounts are on authorized tiers."
                  />
                </div>
              ) : (
                <div className="space-y-3 stagger">
                  {upgradeRequests.map((req) => (
                    <div key={req.id} className="app-card flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        <IconBubble icon="rupee-badge" tint="mint" size={40} />
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[15px] font-bold text-ink">
                              Owner ID: <span className="font-mono text-[13px]">{req.ownerId?.slice(0, 8)}...</span>
                            </span>
                            <Badge variant="brand" className="capitalize">
                              {req.requestedPlan} ({req.billingCycle})
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="text-lg font-extrabold leading-none text-success-ink font-mono-numbers">
                              {formatCurrency((req.amountPaise || 0) / 100)}
                            </span>
                            <span className="text-[13px] font-medium text-muted">
                              Submitted UTR:{' '}
                              <strong className="font-mono font-bold text-ink">{req.utrReference}</strong>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 pl-[62px] sm:pl-0">
                        {req.status === 'approved' ? (
                          <Badge variant="paid" dot>
                            Approved
                          </Badge>
                        ) : (
                          <Button size="md" variant="success" onClick={() => handleApproveUpgrade(req.id)}>
                            <CheckCircle2 className="h-4 w-4" />
                            Approve & Activate Quotas
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : activeTab === 'logs' ? (
            <>
              <PageHeader
                icon="alert"
                tint="rose"
                title="System"
                highlight="Error Logs"
                subtitle="Real-time technical errors, Firebase auth exceptions, and server diagnostics."
                actions={
                  <>
                    <Dropdown
                      aria-label="Filter logs by level"
                      value={logFilter}
                      onChange={(v) => {
                        setLogFilter(v);
                        loadLogs(v);
                      }}
                      containerClassName="w-44"
                      options={[
                        { value: 'all', label: 'All Levels' },
                        { value: 'error', label: 'Errors Only' },
                        { value: 'warn', label: 'Warnings Only' },
                        { value: 'info', label: 'Info Only' },
                      ]}
                    />
                    <Button size="md" variant="outline" onClick={() => loadLogs(logFilter)} loading={loadingLogs}>
                      <RefreshCw className="h-4 w-4" />
                      <span>Refresh</span>
                    </Button>
                  </>
                }
              />

              {loadingLogs && systemLogs.length === 0 ? (
                <ListSkeleton rows={5} />
              ) : systemLogs.length === 0 ? (
                <div className="app-card">
                  <EmptyState
                    icon3d="check"
                    title="No System Errors Detected"
                    description="All cloud services, authentications, and APIs are operating normally."
                  />
                </div>
              ) : (
                <div className="app-card divide-y divide-line px-3 sm:px-5">
                  {systemLogs.map((log) => {
                    const isError = log.level === 'error';
                    const isWarn = log.level === 'warn';
                    return (
                      <div key={log.id} className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <IconBubble
                            icon={isError || isWarn ? 'alert' : 'doc'}
                            tint={isError ? 'rose' : isWarn ? 'peach' : 'sky'}
                            size={42}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                              <Badge variant={isError ? 'danger' : isWarn ? 'pending' : 'cyan'} dot className="capitalize">
                                {log.level}
                              </Badge>
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-2">
                                {log.source === 'client' ? (
                                  <>
                                    <Globe className="h-3.5 w-3.5 text-info" aria-hidden="true" /> Client
                                  </>
                                ) : (
                                  <>
                                    <Zap className="h-3.5 w-3.5 text-warning" aria-hidden="true" /> Server
                                  </>
                                )}
                              </span>
                              <span className="text-xs font-medium text-muted font-mono-numbers">
                                {new Date(log.createdAt ?? 0).toLocaleString('en-IN', {
                                  dateStyle: 'short',
                                  timeStyle: 'medium',
                                })}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 wrap-break-word text-[13.5px] font-semibold text-ink" title={log.message}>
                              {log.message}
                            </p>
                            <p className="mt-0.5 truncate text-[11.5px] text-muted">
                              <span className="font-mono font-bold text-ink-2">{log.code || 'UNKNOWN'}</span>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono">{log.route || '-'}</span>
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 pl-[54px] sm:pl-0">
                          <Button size="md" variant="soft" onClick={() => setSelectedLogForDetails(log)}>
                            Inspect
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Greeting hero matching reference layout */}
              <section className="relative grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] sm:gap-4 lg:gap-6">
                <div className="relative z-10 min-w-0">
                  <h1 className="flex flex-col items-start">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3.5 py-1 text-[12.5px] font-bold text-white shadow-[var(--shadow-brand)]">
                      Welcome back,
                    </span>
                    <span className="mt-2 inline-flex items-start gap-2 text-[30px] font-extrabold leading-[1.04] tracking-[-0.035em] text-ink sm:text-[36px] lg:text-[44px]">
                      <span>{heroRoleTitle}</span>
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 28 28"
                        className="mt-0.5 hidden h-5 w-5 shrink-0 text-brand-400 sm:block lg:h-6 lg:w-6"
                        fill="none"
                      >
                        <path d="M5 10L11 3M9 15L21 9M11 21L23 20" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
                      </svg>
                    </span>
                  </h1>
                  <p className="mt-2 max-w-lg text-[13.5px] font-medium text-ink-2 sm:text-[15px]">
                    Manage the entire PGPass ecosystem from one place.
                  </p>
                  <ul className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px] font-semibold text-ink-2">
                    {['All PGs at a glance', 'Complete control', 'Real-time updates'].map((item) => (
                      <li
                        key={item}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/60 px-2.5 py-0.5 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.35)]"
                      >
                        <Check className="h-3.5 w-3.5 text-brand" strokeWidth={2.8} aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="relative hidden items-center justify-end sm:flex">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-4 rounded-full bg-[radial-gradient(closest-side,rgba(255,255,255,0.75),rgba(238,232,254,0))] blur-xl"
                  />
                  <Illustration
                    name="hero-admin-wide"
                    width={480}
                    priority
                    float
                    className="relative !w-[320px] md:!w-[390px] lg:!w-[465px] xl:!w-[495px] -my-6"
                  />
                </div>
              </section>

              {/* 4 Horizontal platform stat tiles (label top, big number below, 3D icon left, arrow right) */}
              {loadingStats && !stats ? (
                <StatGridSkeleton count={4} />
              ) : (
                <div className="relative z-10 grid grid-cols-1 gap-3 min-[440px]:grid-cols-2 xl:grid-cols-4 stagger">
                  {[
                    { icon: 'house' as const, tint: 'violet', label: 'Total PGs', value: fmtCount(stats?.platformTotalPgs) },
                    { icon: 'users' as const, tint: 'sky', label: 'Active Residents', value: fmtCount(stats?.platformTotalResidents) },
                    { icon: 'bed' as const, tint: 'mint', label: 'Total Beds', value: fmtCount(stats?.platformTotalBeds) },
                    { icon: 'wallet-orange' as const, tint: 'peach', label: 'Loaded Volume', value: formatCurrency(stats?.platformTotalVolume || 0) },
                  ].map((tile) => (
                    <button
                      key={tile.label}
                      type="button"
                      onClick={scrollToDirectory}
                      className={`tint-card tint-${tile.tint} flex h-full w-full items-center gap-3 px-3.5 py-3 text-left press lift`}
                    >
                      <Icon3D name={tile.icon} size={38} />
                      <span className="flex min-w-0 flex-1 flex-col-reverse">
                        <span className="truncate text-[20px] font-extrabold leading-tight tracking-[-0.02em] text-ink font-mono-numbers">
                          {tile.value}
                        </span>
                        <span className="truncate text-[11.5px] font-semibold text-ink-2">
                          {tile.label}
                        </span>
                      </span>
                      <ArrowDot />
                    </button>
                  ))}
                </div>
              )}

              {!stats && !loadingStats && (
                <InfoBanner
                  tone="danger"
                  title="Couldn't load platform telemetry"
                  description="Platform totals and the PG directory are unavailable right now. Check your connection and try again."
                  action={
                    <Button size="sm" variant="outline" onClick={() => loadPlatformData()}>
                      Retry
                    </Button>
                  }
                />
              )}

              {/* Middle row: Platform Analytics + 3×2 Quick Actions */}
              <div
                className={`grid items-stretch gap-5 ${
                  quickActions.length > 0 ? 'lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]' : ''
                }`}
              >
                <AdminAnalyticsCard
                  occupancyPct={occupancyPct}
                  totalResidents={totalResidents}
                  totalBeds={totalBeds}
                  loadedCollected={loadedCollected}
                  loadedPending={loadedPending}
                  allPgs={allPgs}
                />

                {quickActions.length > 0 && (
                  <QuickActionGrid
                    actions={quickActions}
                    columns={qaColumns}
                    onSeeAll={scrollToDirectory}
                  />
                )}
              </div>

              {/* Bottom overview row: Recent PGs + Platform Queue */}
              <div className="grid items-stretch gap-4 lg:grid-cols-2">
                <SectionCard title="Recent PGs" icon="building" className="h-full" onSeeAll={scrollToDirectory}>
                  {allPgs.length === 0 ? (
                    <EmptyState
                      icon3d="building"
                      title="No PGs registered yet"
                      description="Registered PGs will appear here once owners sign up."
                      className="py-4"
                    />
                  ) : (
                    <div className="divide-y divide-line">
                      {allPgs.slice(0, 3).map((pg) => (
                        <ActivityRow
                          key={pg.owner.id}
                          icon="building"
                          tint={pg.owner.accountStatus === 'suspended' ? 'rose' : 'violet'}
                          title={pgTitle(pg)}
                          subtitle={`${pg.owner.name || 'Owner'} · ${pg.occupiedBeds}/${pg.totalBeds} beds occupied`}
                          trailing={
                            <Badge variant={pg.owner.accountStatus === 'suspended' ? 'danger' : pg.setupPending ? 'pending' : 'paid'}>
                              {pg.owner.accountStatus === 'suspended' ? 'Suspended' : pg.setupPending ? 'Setup' : 'Active'}
                            </Badge>
                          }
                          onClick={() => {
                            setSelectedPgId(pg.owner.id);
                            scrollToDirectory();
                          }}
                        />
                      ))}
                    </div>
                  )}
                </SectionCard>

                <SectionCard
                  title="Platform Queue"
                  icon="calendar"
                  className="h-full"
                  onSeeAll={() => goToTab(can('subscriptions.manage') ? 'upgrades' : 'logs')}
                >
                  <div className="divide-y divide-line">
                    {can('subscriptions.manage') && (
                      <ActivityRow
                        icon="rupee-badge"
                        tint="mint"
                        title="Subscription Upgrades"
                        subtitle={
                          upgradeRequests.length > 0
                            ? `${upgradeRequests.length} UTR settlement(s) awaiting approval`
                            : 'Open to inspect pending upgrade requests'
                        }
                        trailing={
                          <Badge variant={upgradeRequests.length > 0 ? 'pending' : 'brand'}>
                            {upgradeRequests.length > 0 ? `${upgradeRequests.length} pending` : 'Review'}
                          </Badge>
                        }
                        onClick={() => goToTab('upgrades')}
                      />
                    )}
                    {can('logs.view') && (
                      <ActivityRow
                        icon="alert"
                        tint={errorLogCount > 0 ? 'rose' : 'sky'}
                        title="System Diagnostics"
                        subtitle={
                          errorLogCount > 0
                            ? `${errorLogCount} error event(s) captured`
                            : 'Inspect server & client error logs'
                        }
                        trailing={
                          <Badge variant={errorLogCount > 0 ? 'danger' : 'paid'}>
                            {errorLogCount > 0 ? `${errorLogCount} errors` : 'Logs'}
                          </Badge>
                        }
                        onClick={() => goToTab('logs')}
                      />
                    )}
                    <ActivityRow
                      icon="building-orange"
                      tint="peach"
                      title="Onboarding & Accounts"
                      subtitle={`${setupPendingCount} setup pending · ${suspendedCount} suspended`}
                      trailing={
                        <Badge variant={suspendedCount > 0 ? 'danger' : setupPendingCount > 0 ? 'pending' : 'paid'}>
                          {setupPendingCount + suspendedCount > 0
                            ? `${setupPendingCount + suspendedCount} flagged`
                            : 'All clear'}
                        </Badge>
                      }
                      onClick={scrollToDirectory}
                    />
                  </div>
                </SectionCard>
              </div>

              {/* PG directory (master list) + selected PG detail */}
              <section id="pg-directory" className="scroll-mt-24 md:scroll-mt-24" aria-label="PG directory">
                <div className={`grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)] ${selectedPg ? 'items-start' : 'items-stretch'}`}>
                  <aside className="app-card flex min-h-[260px] max-h-[26rem] flex-col p-3 sm:p-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6.5rem)]">
                    <SectionHeader
                      title="PG Directory"
                      icon="building"
                      action={
                        <span className="chip shrink-0 font-mono-numbers">
                          {searchQuery.trim()
                            ? `${filteredPgs.length}/${allPgs.length}`
                            : allPgs.length}
                          {stats?.nextCursor ? '+' : ''}
                        </span>
                      }
                      className="px-1"
                    />
                    <SearchInput
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search PG or owner..."
                      aria-label="Search PG or owner"
                    />

                    <div className="-mx-1 mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto px-1 pb-1">
                      {filteredPgs.length === 0 ? (
                        <EmptyState
                          icon3d="building"
                          title={searchQuery.trim() ? 'No matching PGs' : 'No PGs registered yet.'}
                          description={searchQuery.trim() ? 'Try a different PG name, owner or phone.' : undefined}
                          className="py-6"
                        />
                      ) : (
                        filteredPgs.map((pg) => {
                          const isSelected = selectedPg?.owner.id === pg.owner.id;
                          return (
                            <button
                              key={pg.owner.id}
                              type="button"
                              onClick={() => setSelectedPgId(pg.owner.id)}
                              aria-pressed={isSelected}
                              className={`flex w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-colors press ${
                                isSelected ? 'bg-brand-50 ring-1 ring-inset ring-brand-200' : 'hover:bg-lilac'
                              }`}
                            >
                              <IconBubble icon="building" tint={isSelected ? 'violet' : 'slate'} size={42} />
                              <div className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className={`truncate text-[14px] font-bold ${pg.setupPending ? 'text-muted' : 'text-ink'}`}>
                                    {pgTitle(pg)}
                                  </span>
                                </span>
                                <span className="block truncate text-xs font-medium text-muted">
                                  {[pg.owner.name, pg.owner.phone || pg.owner.email].filter(Boolean).join(' · ') ||
                                    'Owner has not finished onboarding'}
                                </span>
                                <span className="mt-1 flex items-center gap-1.5 text-[11.5px] font-semibold font-mono-numbers">
                                  <span className="text-ink-2">{pg.beds.length} beds</span>
                                  <span className="text-faint" aria-hidden="true">
                                    •
                                  </span>
                                  <span className="text-success-ink">{pg.occupiedBeds} occupied</span>
                                </span>
                              </div>
                              {pg.owner.accountStatus === 'suspended' && <Badge variant="danger">Suspended</Badge>}
                            </button>
                          );
                        })
                      )}

                      {/* Cursor pagination — only when not filtering a search locally. */}
                      {stats?.nextCursor && !searchQuery.trim() && (
                        <div className="pt-2">
                          <Button variant="soft" size="full" onClick={loadMorePgs} disabled={loadingMore}>
                            {loadingMore ? 'Loading…' : 'Load more PGs'}
                          </Button>
                        </div>
                      )}
                    </div>
                  </aside>

                  {/* Detail panel: selected PG */}
                  <div className="min-w-0 space-y-4">
                    {selectedPg ? (
                      <>
                        {/* Selected PG header */}
                        <section className="app-card p-4 sm:p-5">
                          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                            <div className="flex min-w-0 items-start gap-3.5">
                              <IconTile icon="building" tint="violet" size={44} />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h2 className="text-lg font-extrabold tracking-[-0.02em] text-ink sm:text-xl">
                                    {pgTitle(selectedPg)}
                                  </h2>
                                  {selectedPg.setupPending && <Badge variant="pending">Setup pending</Badge>}
                                  <Badge variant="neutral" className="font-mono">
                                    ID: {selectedPg.owner.id.slice(0, 8)}
                                  </Badge>
                                  <Badge variant={selectedPg.owner.accountStatus === 'suspended' ? 'danger' : 'paid'} dot>
                                    {selectedPg.owner.accountStatus === 'suspended' ? 'Suspended' : 'Active'}
                                  </Badge>
                                </div>
                                <p className="mt-1 text-[13px] font-medium leading-relaxed text-ink-2">
                                  Owner: {selectedPg.owner.name || '—'} · Phone:{' '}
                                  <span className="font-mono-numbers">{selectedPg.owner.phone || '—'}</span> · UPI:{' '}
                                  {selectedPg.owner.upiId || 'None'}
                                </p>
                                {selectedPg.owner.pgAddress && (
                                  <p className="mt-0.5 text-xs font-medium text-muted">{selectedPg.owner.pgAddress}</p>
                                )}
                              </div>
                            </div>

                            <Button
                              size="md"
                              variant={selectedPg.owner.accountStatus === 'suspended' ? 'success' : 'destructive'}
                              onClick={() =>
                                handleToggleAccountStatus(selectedPg.owner.id, selectedPg.owner.accountStatus || 'active')
                              }
                              className="shrink-0 self-start"
                            >
                              {selectedPg.owner.accountStatus === 'suspended' ? 'Reactivate PG' : 'Suspend Account'}
                            </Button>
                          </div>

                          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:max-w-md">
                            <div className="well px-3.5 py-2.5">
                              <span className="block text-xs font-semibold text-muted">{rentLabel}</span>
                              <span className="block text-base font-extrabold text-ink font-mono-numbers">
                                {rentValue}
                              </span>
                            </div>
                            <div className="well px-3.5 py-2.5">
                              <span className="block text-xs font-semibold text-muted">Occupied / units</span>
                              <span className="block text-base font-extrabold text-success-ink font-mono-numbers">
                                {selectedPg.occupiedBeds} / {selectedPg.beds.length}
                              </span>
                            </div>
                          </div>
                        </section>

                        {/* Bed occupancy matrix */}
                        <SectionCard
                          title="Bed occupancy"
                          icon="bed"
                          action={
                            <span className="chip shrink-0 font-mono-numbers">{selectedPg.beds.length} total beds</span>
                          }
                        >
                          {selectedPg.beds.length >= 500 && (
                            <p className="mb-3 text-xs font-semibold text-info-ink">
                              Showing the first 500 beds for this PG (admin detail is windowed).
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            {selectedPg.beds.map((bed) => {
                              const isOcc = bed.status !== 'vacant';
                              const s = BED_STATUS_STYLE[bed.status] ?? BED_STATUS_STYLE.occupied;
                              return (
                                <div
                                  key={bed.id}
                                  title={`Bed ${bed.bedLabel}: ${isOcc ? bed.tenantName || 'Occupied' : 'Vacant'}`}
                                  className={`grid h-7 w-7 cursor-default select-none place-items-center rounded-lg text-[10.5px] font-bold ring-1 ring-inset font-mono-numbers ${s.cls}`}
                                >
                                  {bed.bedLabel.slice(-1)}
                                </div>
                              );
                            })}
                          </div>
                          {selectedPg.beds.length > 0 && (
                            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
                              {Object.entries(BED_STATUS_STYLE)
                                .filter(([k]) => bedCounts[k])
                                .map(([k, s]) => (
                                  <span key={k} className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                                    <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} aria-hidden="true" />
                                    {s.label}
                                    <span className="text-muted font-mono-numbers">{bedCounts[k]}</span>
                                  </span>
                                ))}
                            </div>
                          )}
                        </SectionCard>

                        {/* Per-PG feature access control (admin, server-enforced) */}
                        <AdminPgFeatures ownerId={selectedPg.owner.id} />

                        {/* Admin act-as-owner management + full history */}
                        <AdminPgManage pg={selectedPg} onChanged={loadPlatformData} />

                        {/* Residents */}
                        <div>
                          <SectionHeader
                            title={`Active leaseholders (${selectedPg.tenants.length})`}
                            icon="users"
                            className="px-1"
                          />
                          {/* Phones get their own list: DataTable's stacked rows are disabled
                              <button>s, which would swallow taps on the nested Copy URL button. */}
                          <div className="app-card p-2 sm:hidden">
                            {selectedPg.tenants.length === 0 ? (
                              <EmptyState
                                icon3d="users"
                                title="No residents yet"
                                description="No residents currently registered in this PG."
                                className="py-8"
                              />
                            ) : (
                              <div className="divide-y divide-line">
                                {tenantsWithRent.map((t) => (
                                  <div key={t.id} className="flex items-center gap-3 px-2 py-3">
                                    <Avatar name={t.name} size="md" />
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-[14px] font-bold text-ink">{t.name}</div>
                                      <div className="truncate text-xs font-medium text-muted">
                                        <span className="font-mono-numbers">+91 {maskPhone(t.phone)}</span> · {t.bedLabel || 'Bed'}
                                      </div>
                                      <div className="text-[13px] font-bold text-ink font-mono-numbers">
                                        {formatCurrency(t.monthlyRent || 0)}
                                        <span className="text-xs font-medium text-muted"> /month</span>
                                      </div>
                                    </div>
                                    <CopyLinkButton onClick={() => handleCopyLink(t.token)} disabled={!t.token} className="h-11" />
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="hidden sm:block">
                            <DataTable
                              columns={residentColumns}
                              data={tenantsWithRent}
                              keyExtractor={(t) => t.id}
                              emptyText="No residents currently registered in this PG."
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="app-card flex h-full min-h-[260px] items-center justify-center">
                        <EmptyState
                          icon3d="building"
                          title="No PG selected"
                          description="Select a PG from the directory to inspect telemetry."
                        />
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </main>
      </div>

      {/* Phone bottom navigation (tab-driven, same look as BottomTabBar) */}
      {tabDefs.length > 0 && <AdminBottomNav tabs={tabDefs} activeTab={activeTab} onSelect={goToTab} />}

      {/* ERROR LOG INSPECT DRAWER */}
      {selectedLogForDetails && (
        <Drawer
          isOpen={!!selectedLogForDetails}
          onClose={() => setSelectedLogForDetails(null)}
          title={`Error Diagnostics: ${selectedLogForDetails.code || selectedLogForDetails.level.toUpperCase()}`}
          description={`Captured at ${new Date(selectedLogForDetails.createdAt ?? 0).toLocaleString('en-IN')}`}
          width="lg"
          footer={
            <Button variant="outline" size="md" onClick={() => setSelectedLogForDetails(null)}>
              Close
            </Button>
          }
        >
          <div className="space-y-4 text-left">
            <div className="space-y-1.5">
              <span className="block text-[13px] font-semibold text-ink-2">Error message</span>
              <div className="wrap-break-word rounded-2xl border border-danger-line bg-danger-bg px-4 py-3 text-[13.5px] font-medium leading-relaxed text-danger-ink">
                {selectedLogForDetails.message}
              </div>
            </div>

            <div className="well divide-y divide-line px-4 py-1">
              <KeyValue
                label="Source & level"
                value={
                  <span className="capitalize">
                    {selectedLogForDetails.source} · {selectedLogForDetails.level}
                  </span>
                }
              />
              <KeyValue
                label="Route / endpoint"
                value={<span className="break-all font-mono text-[12.5px]">{selectedLogForDetails.route || 'N/A'}</span>}
              />
              {selectedLogForDetails.requestId && (
                <KeyValue
                  label="Request ID"
                  value={<span className="break-all font-mono text-[12.5px]">{selectedLogForDetails.requestId}</span>}
                />
              )}
            </div>

            {selectedLogForDetails.details != null && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">Context / details payload</span>
                <pre className="well max-h-48 overflow-x-auto whitespace-pre-wrap p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2">
                  {typeof selectedLogForDetails.details === 'object'
                    ? JSON.stringify(selectedLogForDetails.details, null, 2)
                    : String(selectedLogForDetails.details)}
                </pre>
              </div>
            )}

            {selectedLogForDetails.stack && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">Stack trace</span>
                <pre className="well max-h-56 overflow-x-auto whitespace-pre-wrap p-3.5 font-mono text-[11px] leading-relaxed text-ink-2">
                  {selectedLogForDetails.stack}
                </pre>
              </div>
            )}

            {selectedLogForDetails.userAgent && (
              <div className="space-y-1.5">
                <span className="block text-[13px] font-semibold text-ink-2">User agent</span>
                <p className="well break-all px-3.5 py-2.5 font-mono text-[11px] text-muted">
                  {selectedLogForDetails.userAgent}
                </p>
              </div>
            )}
          </div>
        </Drawer>
      )}
      {confirmDialogEl}
    </div>
  );
}
