'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { LoadError } from '@/components/ui/load-error';
import { CardListSkeleton } from '@/components/ui/skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { Badge } from '@/components/ui/badge';
import { ChevronRight, Search, Download, MapPin, Compass, KeyRound, Link2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { apiPost } from '@/lib/client/api';
import { apiDownloadUrl } from '@/lib/client/tabSession';
import { errorMessage } from '@/lib/utils';
import toast from 'react-hot-toast';
import { SupportLink } from '@/components/ui/support-link';
import { HeroHeader, SectionHeader } from '@/components/ui/dashboard-kit';
import { IconTile } from '@/components/brand/Icon3D';

interface Tenancy {
  tenantId: string;
  pgName: string;
  area?: string;
  bedLabel?: string;
  roomNumber?: string;
  active: boolean;
}

/**
 * Link a PG stay by proving the pass the PG sent (link + 4-digit PIN). The
 * phone typed at sign-up is never trusted on its own, so this is how a resident
 * account first sees its stays.
 */
function LinkStayCard({ onLinked }: { onLinked: () => void }) {
  const [pass, setPass] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (pass.trim().length < 10) return setError('Paste the pass link your PG sent you on WhatsApp.');
    if (!/^\d{4}$/.test(pin)) return setError('Enter the 4-digit PIN (the last 4 digits of your phone).');
    setBusy(true);
    setError('');
    try {
      await apiPost('/api/resident/link', { pass: pass.trim(), pin });
      toast.success('Your PG stay is now linked to this account');
      setPass('');
      setPin('');
      onLinked();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Couldn’t link that pass. Please check the link and PIN.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="app-card space-y-3 p-5" aria-labelledby="link-stay-title">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand">
          <Link2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h2 id="link-stay-title" className="text-[16px] font-extrabold text-ink">Link your PG stay</h2>
          <p className="mt-0.5 text-[13px] font-medium leading-relaxed text-muted">
            Paste the pass link your PG sent you and enter its PIN. This keeps your rent and stay details private to you.
          </p>
        </div>
      </div>
      <Input
        label="Pass link"
        leading={<Link2 />}
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder="https://…/t/…"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
      />
      <Input
        label="PIN"
        leading={<KeyRound />}
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        placeholder="Last 4 digits of your phone"
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
        error={error || undefined}
      />
      <Button type="submit" variant="solid" size="full" loading={busy} className="!h-12">
        Link my stay
      </Button>
    </form>
  );
}

export default function ResidentHome() {
  // A transient server error no longer looks like "you have no PG" — a genuine
  // empty response still shows the discover state; a failure shows error + Retry.
  const { data, loading, error, reload } = useAsyncData(
    () =>
      fetchJson<{ resident?: { name?: string }; tenancies?: Tenancy[] }>(
        '/api/resident/me'
      ),
    []
  );
  const resident = data?.resident ?? null;
  const tenancies = data?.tenancies ?? [];
  const [showLink, setShowLink] = useState(false);

  if (loading) {
    return (
      <div className="space-y-5 pt-2" aria-busy="true">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2.5 pt-2">
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-8 w-44" />
            <Skeleton className="h-4 w-40 rounded-full" />
            <Skeleton className="h-9 w-36 rounded-full" />
          </div>
          <Skeleton className="h-28 w-36 rounded-[28px]" />
        </div>
        <CardListSkeleton rows={2} height="h-[84px]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="pt-2">
        <LoadError message={error} onRetry={reload} title="Couldn’t load your home" />
      </div>
    );
  }

  // The resident's current PG (first active tenancy) — shown as the location chip
  // as "PG name, Area" (matches the reference), area omitted if unknown.
  const activeTenancy = tenancies.find((t) => t.active);
  const currentPg = activeTenancy
    ? [activeTenancy.pgName, activeTenancy.area].filter(Boolean).join(', ')
    : undefined;

  return (
    <div className="space-y-5 pt-2">
      <HeroHeader
        variant="light"
        title="Hello,"
        highlight={
          <>
            {resident?.name || 'there'}{' '}
            {/* Own colour so the emoji isn't clipped by the gradient text fill. */}
            <span className="text-ink">👋</span>
          </>
        }
        subtitle={tenancies.length > 0 ? 'Welcome back to your PG!' : 'Find and join a PG to get started'}
        meta={
          currentPg ? (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/85 px-3.5 py-2 text-[13px] font-semibold text-ink shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)]">
              <MapPin className="h-4 w-4 shrink-0 text-brand" />
              <span className="truncate">{currentPg}</span>
            </span>
          ) : undefined
        }
        illustration="hero-resident"
      >
        <Link href="/resident/discover" className="btn-soft !h-11 !px-4 text-[13px]">
          <Compass className="h-4 w-4 text-brand" /> Discover PGs
        </Link>
        <Link href="/resident/requests" className="btn-soft !h-11 !px-4 text-[13px]">
          <Search className="h-4 w-4 text-brand" /> My requests
        </Link>
      </HeroHeader>

      {tenancies.length === 0 || showLink ? (
          <LinkStayCard onLinked={reload} />
        ) : (
          <button
            type="button"
            onClick={() => setShowLink(true)}
            className="min-h-11 text-[13px] font-bold text-brand-700 hover:underline"
          >
            Have a pass for another stay? Link it
          </button>
        )}
      {tenancies.length === 0 ? (
        <div className="app-card p-2">
          <EmptyState
            illustration="clipboard"
            title="No PG linked yet"
            description="Link the pass your PG sent you above, or find a PG and ask to join — the owner confirms your room and it appears here."
            action={
              <Link href="/resident/discover" className="btn-pill">
                <Search className="w-4 h-4" /> Find a PG
              </Link>
            }
          />
        </div>
      ) : (
        <section>
          <SectionHeader title="My PGs" icon="house" className="px-1" />
          <div className="space-y-3 stagger">
            {tenancies.map((t) => (
              <Link
                key={t.tenantId}
                href={`/resident/tenancy/${t.tenantId}`}
                className="app-card press lift flex items-center gap-3.5 p-3.5 sm:p-4"
              >
                <IconTile icon="building" tint={t.active ? 'violet' : 'slate'} size={42} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[15.5px] font-extrabold tracking-[-0.01em] text-ink">{t.pgName}</span>
                    {!t.active && <Badge variant="vacant">Past</Badge>}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium text-ink-2/75">
                    {t.roomNumber ? `Room ${t.roomNumber} · ` : ''}Bed {t.bedLabel || '—'}
                  </div>
                </div>
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-brand">
                  <ChevronRight className="h-4.5 w-4.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Privacy control: DPDP data-access/export of the resident's own data. */}
      <div className="flex flex-col items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => {
            const a = document.createElement('a');
            a.href = apiDownloadUrl('/api/resident/export', 'resident');
            a.download = '';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }}
          className="inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-ink-2 transition-colors hover:bg-white/60 hover:text-brand-700 press"
        >
          <Download className="w-4 h-4 text-brand" /> Download my data
        </button>
        <DeleteMyAccount />
        <SupportLink subject="Resident support request" />
      </div>
    </div>
  );
}

/**
 * DPDP: delete my app account (soft — restorable by support for 30 days). The
 * PG's own records of the stay (rent, deposit, pass link) are not touched.
 */
function DeleteMyAccount() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-11 items-center rounded-full px-4 text-[12.5px] font-semibold text-muted transition-colors hover:text-danger press"
      >
        Delete my account
      </button>
    );
  }
  return (
    <div className="app-card w-full max-w-md space-y-3 p-4 text-left">
      <p className="text-[13.5px] font-bold text-ink">Delete your PGPass account?</p>
      <p className="text-[12.5px] font-medium text-muted">
        You’ll be signed out everywhere and won’t be able to sign in. Your PG keeps its own records of your stay, bills and
        deposit, and your pass link keeps working. Changed your mind? Contact support within 30 days to restore the account.
      </p>
      <Input label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          disabled={typed !== 'DELETE' || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await apiPost('/api/resident/account/delete', { confirm: 'DELETE' });
              toast.success('Your account was deleted.');
              // Full reload so the signed-out state is clean everywhere in this tab.
              window.location.replace(new URL('/resident/login', window.location.origin).href);
            } catch (e: unknown) {
              toast.error(errorMessage(e, 'Could not delete your account'));
              setBusy(false);
            }
          }}
        >
          Delete my account
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
          Keep my account
        </Button>
      </div>
    </div>
  );
}
