'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  ArrowRightLeft,
  BedDouble,
  CheckCircle2,
  Copy,
  Eye,
  LogOut,
  Mail,
  Phone,
  Send,
  Undo2,
  UserPlus,
} from 'lucide-react';
import type { Bed, BedStatus, RentRecord, Tenant } from '@/types';
import { depositPaidRupees, formatCurrency, getCurrentPeriod, getWhatsAppLink, telHref } from '@/lib/utils';
import { isOwed } from '@/lib/client/rentStatus';
import { copyText } from '@/lib/client/clipboard';
import { Avatar } from '@/components/ui/avatar';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { ProgressBar } from '@/components/ui/progress-bar';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { KeyValue, StatTile } from '@/components/ui/dashboard-kit';
import { Icon3D, IconBubble } from '@/components/brand/Icon3D';
import { DocumentUploader } from '@/components/owner/DocumentUploader';
import { TenantPhotoGallery } from '@/components/owner/TenantPhotoGallery';
import { bedPeriodStatus, type BedPeriodStatus } from './bedStatus';
import { BedSettings } from './BedSettings';
import type { BedRentActions } from './useBedRentActions';
import { TransferBedDrawer } from './TransferBedDrawer';
import { AdvanceRentDrawer, RentChangeDrawer } from './RentPlanDrawers';
import { periodLabel, rentForPeriod } from '@/lib/rentPlan';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';

export interface BedPermissions {
  canTenants: boolean;
  canRent: boolean;
  canBeds: boolean;
  canGuests: boolean;
  isOwner: boolean;
}

const STATUS_PILL: Record<Exclude<BedPeriodStatus, 'vacant' | 'maintenance'>, { variant: NonNullable<BadgeProps['variant']>; label: string }> = {
  paid: { variant: 'paid', label: 'Paid' },
  verify: { variant: 'verify', label: 'Verify' },
  due: { variant: 'pending', label: 'Due' },
  noBill: { variant: 'default', label: 'No bill' },
  guest: { variant: 'cyan', label: 'Guest' },
};

/**
 * Bed detail drawer for Rooms & Beds: resident, rent for the selected month,
 * part payments, reminders, documents, portal link, move-out, adding a resident
 * or guest to a vacant bed, and the bed's own settings (rent / name /
 * maintenance / remove). Buttons follow the viewer's permissions; the API
 * enforces the same.
 */
export function BedDetailDrawer({
  bed,
  record,
  tenant,
  paidOverride,
  beds,
  pgName,
  perms,
  rent,
  onClose,
  onAddResident,
  onCheckInGuest,
  onStatusChanged,
  onDeleted,
}: {
  /** The bed to show (null = closed). */
  bed: Bed | null;
  /** The selected month's rent record for the bed's resident. */
  record: RentRecord | null;
  tenant: Tenant | null;
  /** Optimistic "just marked paid" until the live record catches up. */
  paidOverride: boolean;
  beds: Bed[];
  pgName: string;
  perms: BedPermissions;
  rent: BedRentActions;
  /** Must be stable (useCallback) — the drawer re-focuses when it changes. */
  onClose: () => void;
  onAddResident: (bed: Bed) => void;
  onCheckInGuest: (bed: Bed) => void;
  onStatusChanged: (bed: Bed, status: BedStatus) => void;
  onDeleted: (bed: Bed) => void;
}) {
  const [askConfirm, confirmDialog] = useConfirm();
  // "Move to another bed" sheet for the resident of this bed.
  const [transferFrom, setTransferFrom] = useState<Bed | null>(null);
  const [rentSheet, setRentSheet] = useState<null | 'change' | 'advance'>(null);

  const status = bed ? bedPeriodStatus(bed, record) : null;
  const isPaid = paidOverride || status === 'paid';
  const owed = !isPaid && isOwed(record);

  let footer: React.ReactNode = null;
  if (bed && status === 'guest') {
    footer = perms.canGuests ? (
      <Link href="/guests" className="btn-pill w-full">
        <BedDouble className="h-4 w-4" />
        <span>Manage Guest · Check out</span>
      </Link>
    ) : null;
  } else if (bed && status === 'vacant') {
    const actions = [
      perms.canTenants && (
        <Button key="add" size="full" onClick={() => onAddResident(bed)}>
          <UserPlus className="h-4 w-4" />
          <span>Add Resident</span>
        </Button>
      ),
      perms.canGuests && (
        <Button key="guest" size="full" variant="outline" onClick={() => onCheckInGuest(bed)}>
          <BedDouble className="h-4 w-4" />
          <span>Check in Guest</span>
        </Button>
      ),
    ].filter(Boolean);
    footer = actions.length ? (
      <div className={`grid w-full gap-2 ${actions.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>{actions}</div>
    ) : null;
  } else if (bed && status !== 'maintenance') {
    const canVacate = perms.canTenants && !!bed.tenantId;
    const showProof = perms.canRent && record?.status === 'verify' && !isPaid;
    const showMarkPaid = perms.canRent && owed;
    const showReverse = perms.isOwner && isPaid && !!record?.id;
    if (canVacate || showProof || showMarkPaid || showReverse) {
      footer = (
        <div className="flex w-full flex-wrap items-center gap-2">
          {canVacate && (
            <Button variant="destructive" onClick={() => rent.requestVacate(bed)}>
              <LogOut className="h-4 w-4" />
              <span>Vacate Bed</span>
            </Button>
          )}
          {canVacate && (
            <Button variant="outline" onClick={() => setTransferFrom(bed)}>
              <ArrowRightLeft className="h-4 w-4" />
              <span>Move bed</span>
            </Button>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {showProof && record && (
              <Button onClick={() => rent.openProof(bed, record)}>
                <Eye className="h-4 w-4" />
                <span>View Proof</span>
              </Button>
            )}
            {showMarkPaid && (
              <Button variant="success" disabled={rent.busy} onClick={() => rent.markPaid(bed, record)}>
                <CheckCircle2 className="h-4 w-4" />
                <span>Mark as Paid</span>
              </Button>
            )}
            {showReverse && record && (
              <Button variant="outline" onClick={() => rent.requestReverse(bed, record)}>
                <Undo2 className="h-4 w-4" />
                <span>Reverse Payment</span>
              </Button>
            )}
          </div>
        </div>
      );
    }
  }

  return (
    <>
      <Drawer
        isOpen={!!bed}
        onClose={onClose}
        title={bed ? `Bed ${bed.bedLabel}` : 'Bed Details'}
        description={bed ? `Room ${bed.roomNumber} · Floor ${bed.floor}` : ''}
        width="md"
        footer={footer}
      >
        {bed && status && (
          <DrawerBody
            // Fresh local state (part-payment amount, edit form) per bed.
            key={bed.id}
            bed={bed}
            status={status}
            isPaid={isPaid}
            owed={owed}
            record={record}
            tenant={tenant}
            beds={beds}
            pgName={pgName}
            perms={perms}
            rent={rent}
            askConfirm={askConfirm}
            onStatusChanged={onStatusChanged}
            onDeleted={onDeleted}
            onRentSheet={setRentSheet}
          />
        )}
      </Drawer>
      {tenant && rentSheet === 'change' && <RentChangeDrawer tenant={tenant} onClose={() => setRentSheet(null)} />}
      {tenant && rentSheet === 'advance' && <AdvanceRentDrawer tenant={tenant} onClose={() => setRentSheet(null)} />}
      {/* Outside the drawer panel: fixed-position dialog. */}
      {confirmDialog}
      {transferFrom && (
        <TransferBedDrawer
          key={transferFrom.id}
          bed={transferFrom}
          beds={beds}
          residentName={tenant?.name || transferFrom.tenantName || 'Resident'}
          onClose={() => setTransferFrom(null)}
          onMoved={() => {
            setTransferFrom(null);
            onClose(); // the live grid shows the resident in the new bed
          }}
        />
      )}
    </>
  );
}

function DrawerBody({
  bed,
  status,
  isPaid,
  owed,
  record,
  tenant,
  beds,
  pgName,
  perms,
  rent,
  askConfirm,
  onStatusChanged,
  onDeleted,
  onRentSheet,
}: {
  bed: Bed;
  status: BedPeriodStatus;
  isPaid: boolean;
  owed: boolean;
  record: RentRecord | null;
  tenant: Tenant | null;
  beds: Bed[];
  pgName: string;
  perms: BedPermissions;
  rent: BedRentActions;
  askConfirm: ReturnType<typeof useConfirm>[0];
  onStatusChanged: (bed: Bed, status: BedStatus) => void;
  onDeleted: (bed: Bed) => void;
  onRentSheet: (sheet: 'change' | 'advance') => void;
}) {
  const [partialAmount, setPartialAmount] = useState('');
  // The resident's agreed rent for the bill month on screen (else this month).
  const [thisMonth] = useState(() => getCurrentPeriod());
  const agreedPaise = tenant ? rentForPeriod(tenant, record?.period || thisMonth) : undefined;
  const settings = (
    <BedSettings
      bed={bed}
      beds={beds}
      canEdit={perms.canBeds}
      canDelete={perms.isOwner}
      askConfirm={askConfirm}
      onStatusChanged={onStatusChanged}
      onDeleted={onDeleted}
    />
  );

  if (status === 'vacant' || status === 'maintenance') {
    const maintenance = status === 'maintenance';
    return (
      <div className="space-y-4 text-left">
        <div
          className={`tint-card ${maintenance ? 'tint-amber' : 'tint-slate'} flex flex-col items-center gap-1 px-6 py-6 text-center`}
        >
          <Icon3D name={maintenance ? 'wrench-orange' : 'bed'} size={46} />
          <span className="mt-2 text-[13px] font-medium text-muted">This bed is currently</span>
          <span className="text-lg font-extrabold tracking-[-0.015em] text-ink">
            {maintenance ? 'Under maintenance' : 'Vacant'}
          </span>
          <span className="font-mono-numbers text-[15px] font-extrabold text-brand-700">
            {formatCurrency(bed.monthlyRent)}/month
          </span>
        </div>
        {settings}
      </div>
    );
  }

  const pill = isPaid ? STATUS_PILL.paid : STATUS_PILL[status as keyof typeof STATUS_PILL] ?? STATUS_PILL.noBill;
  const due = record?.amountDuePaise ?? 0;
  const paid = record?.amountPaidPaise ?? 0;

  return (
    <div className="space-y-4 text-left">
      {/* Resident */}
      <div className="well p-4">
        <div className="flex items-center gap-3">
          <Avatar name={bed.tenantName || 'Resident'} size="lg" />
          <h4 className="min-w-0 flex-1 truncate text-base font-extrabold tracking-[-0.01em] text-ink">
            {bed.tenantName || (status === 'guest' ? 'Guest' : 'Resident')}
          </h4>
          <Badge variant={pill.variant} dot={pill.variant !== 'default'}>
            {pill.label}
          </Badge>
        </div>
        {(bed.tenantPhone || tenant?.moveInDate) && (
          <div className="mt-3 divide-y divide-line border-t border-line">
            {bed.tenantPhone && <KeyValue label="Phone" value={bed.tenantPhone} />}
            {tenant && <RulesStatus tenant={tenant} />}
            {tenant?.moveInDate && (
              <KeyValue
                label="Resident since"
                value={new Date(tenant.moveInDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}
              />
            )}
          </div>
        )}
      </div>

      {/* Money */}
      <div className="grid grid-cols-2 gap-3">
        <StatTile
          icon="rupee"
          tint="mint"
          label="Monthly Rent"
          value={formatCurrency(agreedPaise ? agreedPaise / 100 : bed.monthlyRent)}
          caption={
            tenant?.scheduledRent && tenant.scheduledRent.effectivePeriod > (record?.period || thisMonth)
              ? `${formatCurrency(tenant.scheduledRent.amountPaise / 100)} from ${periodLabel(tenant.scheduledRent.effectivePeriod)}`
              : undefined
          }
        />
        <StatTile
          icon="wallet-sm"
          tint="violet"
          label="Security Deposit"
          value={formatCurrency(depositPaidRupees(tenant))}
          caption={
            tenant?.securityDepositPaise && depositPaidRupees(tenant) < tenant.securityDepositPaise / 100
              ? `of ${formatCurrency(tenant.securityDepositPaise / 100)} agreed`
              : undefined
          }
        />
      </div>

      {/* Rent plan: revise the rent / record months paid in advance */}
      {tenant?.id && !tenant.moveOutDate && (perms.canTenants || perms.canRent) && (
        <div className="grid grid-cols-2 gap-2">
          {perms.canTenants && (
            <Button variant="outline" onClick={() => onRentSheet('change')}>
              Change rent
            </Button>
          )}
          {perms.canRent && (
            <Button variant="outline" onClick={() => onRentSheet('advance')}>
              Advance rent
            </Button>
          )}
        </div>
      )}

      {/* Part / advance payment — while this month's bill is still owed */}
      {perms.canRent && owed && record && due > 0 && (
        <div className="well space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-ink-2">Collection Progress</span>
            <span className="font-mono-numbers text-[13px] font-semibold text-muted">
              {formatCurrency(paid / 100)} / {formatCurrency(due / 100)}
            </span>
          </div>
          <ProgressBar color="emerald" value={Math.min(100, Math.round((paid / Math.max(1, due)) * 100))} />
          <form
            className="flex flex-col gap-2 min-[400px]:flex-row min-[400px]:items-center"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await rent.recordPartial(record, Number(partialAmount))) setPartialAmount('');
            }}
          >
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              placeholder="Amount (₹)"
              aria-label="Part payment amount (₹)"
              value={partialAmount}
              onChange={(e) => setPartialAmount(e.target.value)}
            />
            <Button type="submit" size="lg" variant="outline" disabled={rent.busy}>
              Record Part Payment
            </Button>
          </form>
        </div>
      )}

      {/* Contact */}
      {bed.tenantPhone && (
        <div className="space-y-2">
          <h4 className="text-[13px] font-bold text-ink-2">Direct actions</h4>
          <div className="grid grid-cols-2 gap-2.5">
            <a href={telHref(bed.tenantPhone)} className="btn-soft h-11 text-sm">
              <Phone className="h-4 w-4 text-brand" />
              <span>Call</span>
            </a>
            <a
              href={getWhatsAppLink(
                bed.tenantPhone,
                `Namaste ${bed.tenantName || 'Resident'} ji 🙏, this is a note regarding Bed ${bed.bedLabel} at ${pgName}.`
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[linear-gradient(135deg,#4FD69C_0%,#1FAE76_50%,#128A5B_100%)] px-4 text-sm font-bold text-white shadow-[0_12px_24px_-10px_rgba(18,138,91,0.5),inset_0_1px_0_rgba(255,255,255,0.3)] transition-[filter] hover:brightness-105 press"
            >
              <Send className="h-4 w-4" />
              <span>WhatsApp</span>
            </a>
          </div>
          {/* Email reminder from the owner's Gmail — only while rent is owed. */}
          {perms.canRent && owed && record?.id && (
            <Button
              variant="outline"
              size="full"
              loading={rent.emailingRecordId === record.id}
              onClick={() => rent.emailReminder(bed, record)}
            >
              <Mail className="h-4 w-4" />
              <span>Email rent reminder</span>
            </Button>
          )}
        </div>
      )}

      {/* ID proof + agreement */}
      {perms.canTenants && tenant?.id && (
        <div className="space-y-2">
          <DocumentUploader tenantId={tenant.id} photoType="id_proof" />
          <DocumentUploader tenantId={tenant.id} photoType="agreement" />
        </div>
      )}

      {/* Photo vault */}
      {perms.canTenants && tenant?.id && (
        <div className="space-y-2.5">
          <h4 className="flex items-center gap-2 text-[13px] font-bold text-ink-2">
            <Icon3D name="doc-green" size={22} />
            Document &amp; Photo Vault
          </h4>
          <TenantPhotoGallery tenantId={tenant.id} />
        </div>
      )}

      {/* Emergency contact */}
      {tenant?.emergencyContactPhone && (
        <div className="well flex items-center gap-3 p-3.5">
          <IconBubble icon="person" tint="peach" size={40} />
          <div className="min-w-0 flex-1">
            <span className="block text-xs font-semibold text-muted">Emergency contact</span>
            <span className="block truncate text-[13.5px] font-bold text-ink">
              {tenant.emergencyContactName || 'Contact'}
              {tenant.emergencyContactRelation ? ` · ${tenant.emergencyContactRelation}` : ''}
            </span>
            <span className="block font-mono-numbers text-xs font-medium text-muted">{tenant.emergencyContactPhone}</span>
          </div>
          <a
            href={telHref(tenant.emergencyContactPhone)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white text-brand-700 shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)] transition-colors hover:bg-brand-50 press"
            aria-label="Call emergency contact"
          >
            <Phone className="h-4 w-4" />
          </a>
        </div>
      )}

      {/* Resident pass link */}
      {tenant?.token && <PortalLink token={tenant.token} />}

      {settings}
    </div>
  );
}

function PortalLink({ token }: { token: string }) {
  // The drawer only opens after the client has loaded beds, so `window` exists.
  const path = `/t/${token}`;
  return (
    <div className="well space-y-2.5 p-4">
      <span className="flex items-center gap-2 text-[13px] font-bold text-ink-2">
        <Icon3D name="doc" size={22} />
        Resident Private Portal Link
      </span>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-xl border border-line bg-white/85 px-3 py-2.5 font-mono text-[12px] text-ink-2">
          {typeof window !== 'undefined' ? `${window.location.origin}${path}` : path}
        </span>
        <Button
          variant="soft"
          onClick={async () => {
            // copyText falls back to execCommand on insecure origins / old browsers.
            if (await copyText(`${window.location.origin}/t/${token}`)) toast.success('Link copied');
            else toast.error('Could not copy — long-press the link to copy it manually');
          }}
        >
          <Copy className="h-4 w-4" />
          <span>Copy</span>
        </Button>
      </div>
    </div>
  );
}

/** Has this resident accepted the PG's current house rules? */
function RulesStatus({ tenant }: { tenant: Tenant }) {
  const propertyId = tenant.propertyId || tenant.ownerId;
  const { data } = useAsyncData(
    () => fetchJson<{ version: number }>(`/api/house-rules?propertyId=${encodeURIComponent(propertyId)}`).catch(() => null),
    [propertyId]
  );
  if (!data || data.version === 0) return null;
  const acc = tenant.rulesAcceptance;
  const value = !acc
    ? 'Not accepted yet'
    : acc.version >= data.version
      ? `Accepted · ${new Date(acc.at).toLocaleDateString('en-IN')}`
      : `Accepted an older version · new one pending`;
  return <KeyValue label="House rules" value={value} />;
}
