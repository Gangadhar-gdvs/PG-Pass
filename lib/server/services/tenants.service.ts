import 'server-only';
import { adminDb } from '../firebase-admin';
import { Tenant, Bed } from '@/types';
import { AppError } from '../api/withErrorHandler';
import { BED_STATUS, ACCOUNT_STATUS, RENT_STATUS } from '@/lib/constants/status';
import {
  MAX_LIST_LIMIT,
  SOFT_DELETE_UNDO_DAYS,
  PORTAL_TOKEN_TTL_DAYS,
} from '@/lib/constants/limits';
import { generatePortalToken, hashToken } from '../security/tokens';
import { userNotificationsService } from './userNotifications.service';
import { residentEmailService } from './residentEmail.service';
import { tsToMillis, getCurrentPeriod, normalizePhone } from '@/lib/utils';
import { firstBillFor } from '@/lib/rentEligibility';
import { addMonths, PERIOD_RE, rentForPeriod, withBaseRent } from '@/lib/rentPlan';
import { env } from '@/lib/env';
import { Timestamp, type Transaction } from 'firebase-admin/firestore';

export interface CreateTenantInput {
  bedId: string;
  propertyId?: string; // defaults to ownerId (primary property)
  name: string;
  phone: string;
  email?: string;
  idProofType: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelation?: string;
  securityDepositPaise: number;
  depositPaidPaise?: number;
  moveInDate: string;
  initialRentAmountPaise?: number;
}

export class TenantsService {
  async listTenants(
    ownerId: string,
    includeDeleted = false,
    limitCount = 50,
    startAfterId?: string
  ): Promise<Tenant[]> {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);
    let q = adminDb
      .collection('tenants')
      .where('ownerId', '==', ownerId)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit);

    if (startAfterId) {
      const cursor = await adminDb.collection('tenants').doc(startAfterId).get();
      if (cursor.exists) {
        q = q.startAfter(cursor);
      }
    }

    const snap = await q.get();
    let tenants = snap.docs.map((d) => ({ ...d.data(), id: d.id } as Tenant));

    if (!includeDeleted) {
      tenants = tenants.filter((t) => !t.deletedAt);
    }

    return tenants;
  }

  /**
   * ALL active (non-deleted) tenants for an owner, paginated past the per-page
   * MAX_LIST_LIMIT cap. For SERVER-SIDE fan-outs (notice broadcast, compose
   * ownership check) where truncating at 100 would silently drop residents in
   * large PGs. Hard-capped at `max` as a safety bound.
   */
  async listAllActiveTenants(ownerId: string, max = 2000): Promise<Tenant[]> {
    const out: Tenant[] = [];
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    // Page in chunks of MAX_LIST_LIMIT until exhausted or the safety cap is hit.
    for (;;) {
      let q = adminDb
        .collection('tenants')
        .where('ownerId', '==', ownerId)
        .orderBy('createdAt', 'desc')
        .limit(MAX_LIST_LIMIT);
      if (cursor) q = q.startAfter(cursor);
      const snap = await q.get();
      if (snap.empty) break;
      for (const d of snap.docs) {
        const t = { ...d.data(), id: d.id } as Tenant;
        // Active = living there now: moved-out residents keep their record as
        // history but must not get notices / messages meant for current residents.
        if (!t.deletedAt && !t.moveOutDate) out.push(t);
      }
      if (out.length >= max || snap.size < MAX_LIST_LIMIT) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return out.slice(0, max);
  }

  async getTenant(tenantId: string, ownerId: string): Promise<Tenant> {
    const doc = await adminDb.collection('tenants').doc(tenantId).get();
    if (!doc.exists) {
      throw new AppError(404, 'Tenant not found');
    }
    const data = doc.data() as Tenant;
    if (data.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized tenant access');
    }
    return { ...data, id: doc.id };
  }

  /**
   * Atomic bed booking + tenant creation + portal token generation + initial rent record.
   */
  async createTenant(
    ownerId: string,
    input: CreateTenantInput,
    opts: {
      /** Confirming a resident's join request: verified + completed in the SAME
       *  transaction, and the stay is linked to that resident's account. */
      joinRequestId?: string;
    } = {}
  ) {
    // Owner read + quota count are independent → run in parallel.
    // Quota = residents CURRENTLY living here (beds they hold). Counting tenant
    // docs would include moved-out residents (move-out keeps `deletedAt: null`
    // so history stays listed), blocking a full PG from re-letting a bed.
    const [ownerDoc, activeCountSnap] = await Promise.all([
      adminDb.collection('owners').doc(ownerId).get(),
      adminDb
        .collection('beds')
        .where('ownerId', '==', ownerId)
        .where('deletedAt', '==', null)
        .where('status', '==', BED_STATUS.OCCUPIED)
        .count()
        .get(),
    ]);
    if (!ownerDoc.exists) {
      throw new AppError(404, 'Owner profile not found');
    }
    const ownerData = ownerDoc.data()!;
    const maxTenants = ownerData.maxTenants ?? 20;

    if (activeCountSnap.data().count >= maxTenants) {
      throw new AppError(
        403,
        `Tenant quota reached (${maxTenants} tenants). Please upgrade your plan in Billing.`
      );
    }

    const rawPortalToken = generatePortalToken();
    const tokenHash = hashToken(rawPortalToken);
    const tenantRef = adminDb.collection('tenants').doc();
    const bedRef = adminDb.collection('beds').doc(input.bedId);
    const portalTokenRef = adminDb.collection('portal_tokens').doc(tokenHash);

    // Store the CANONICAL 10-digit key (normalizePhone) so a resident account —
    // whose phone is also stored as 10 digits — always matches on the
    // `tenants.where('phone','==',resident.phone)` lookup. Previously this kept
    // ALL digits (`replace(/\D/g,'')`), so a tenant entered with a country code
    // (e.g. "91…", 12 digits) would never match a 10-digit resident → the
    // resident saw none of their tenancies. The normal UI already sends 10
    // digits; this hardens non-UI/legacy callers too.
    const phoneCleaned = normalizePhone(input.phone);
    const phoneLast4 = phoneCleaned.slice(-4);
    const depositPaid = input.depositPaidPaise ?? 0;

    let createdTenant: Tenant;
    const now = Timestamp.now();
    const tokenExpiresAt = new Date();
    tokenExpiresAt.setDate(tokenExpiresAt.getDate() + PORTAL_TOKEN_TTL_DAYS);

    const joinRef = opts.joinRequestId ? adminDb.collection('join_requests').doc(opts.joinRequestId) : null;

    // Atomic transaction: assert bed is vacant and update bed + tenant simultaneously
    await adminDb.runTransaction(async (transaction) => {
      const bedDoc = await transaction.get(bedRef);
      if (!bedDoc.exists) {
        throw new AppError(404, 'Selected bed not found');
      }
      // Join-request confirmation: must still be this owner's ACCEPTED request
      // (a retry or double-tap can't create a second stay).
      let residentUid: string | undefined;
      let rulesAcceptance: { version: number; at: string; via: 'join_request' } | undefined;
      if (joinRef) {
        const joinDoc = await transaction.get(joinRef);
        const jr = joinDoc.data();
        if (!joinDoc.exists || jr?.ownerId !== ownerId) {
          throw new AppError(404, 'Join request not found');
        }
        if (jr?.status !== 'accepted' && jr?.status !== 'approved') {
          throw new AppError(
            409,
            jr?.status === 'completed'
              ? 'A room has already been confirmed for this request.'
              : 'Accept the request first, then confirm the room.'
          );
        }
        residentUid = jr.residentId as string;
        await TenantsService.assertNoOtherOpenStay(transaction, residentUid);
        // The house rules the resident accepted when asking to join carry over.
        if (typeof jr.rulesAcceptedVersion === 'number') {
          rulesAcceptance = { version: jr.rulesAcceptedVersion, at: (jr.rulesAcceptedAt as string) || now.toDate().toISOString(), via: 'join_request' };
        }
      }

      const bedData = bedDoc.data() as Bed;
      if (bedData.ownerId !== ownerId) {
        throw new AppError(403, 'Unauthorized bed assignment');
      }
      // A removed (soft-deleted) bed can't take a resident — it's invisible in
      // every active view and the plan quota, and re-adding it later would
      // detach the resident.
      if (bedData.deletedAt) {
        throw new AppError(404, 'Selected bed not found');
      }

      if (bedData.status !== BED_STATUS.VACANT) {
        throw new AppError(
          409,
          `Bed ${bedData.roomNumber}-${bedData.bedLabel} is already occupied or in maintenance.`
        );
      }

      createdTenant = {
        id: tenantRef.id,
        ownerId,
        propertyId: input.propertyId || bedData.propertyId || ownerId,
        ownerName: ownerData.name,
        bedId: input.bedId,
        roomNumber: bedData.roomNumber,
        bedLabel: bedData.bedLabel,
        name: input.name.trim(),
        phone: phoneCleaned,
        phoneLast4,
        email: input.email?.trim().toLowerCase() || undefined,
        idProofType: input.idProofType,
        emergencyContactName: input.emergencyContactName?.trim() || undefined,
        emergencyContactPhone: input.emergencyContactPhone?.replace(/\D/g, '') || undefined,
        emergencyContactRelation: input.emergencyContactRelation?.trim() || undefined,
        accountStatus: ACCOUNT_STATUS.ACTIVE,
        securityDepositPaise: input.securityDepositPaise,
        depositPaidPaise: depositPaid,
        moveInDate: input.moveInDate,
        // The rent agreed with THIS resident (may differ from the bed's list
        // price). Every monthly bill uses it — the nightly job used to fall back
        // to the bed rate from month two.
        rentAmountPaise: input.initialRentAmountPaise ?? bedData.rentAmountPaise,
        monthlyRent: Math.round((input.initialRentAmountPaise ?? bedData.rentAmountPaise ?? 0) / 100),
        // Persist the raw portal token on the owner-scoped tenant doc so the
        // owner can re-share the resident pass link any time after creation
        // (only the hash is kept server-side in portal_tokens, so the raw value
        // is unrecoverable otherwise). Access is still gated by the last-4 PIN
        // + lockout — the token alone is not sufficient to view the portal.
        token: rawPortalToken,
        ...(residentUid ? { residentUid } : {}),
        ...(rulesAcceptance ? { rulesAcceptance, rulesAcceptanceHistory: [rulesAcceptance] } : {}),
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      // 1. Create tenant doc
      transaction.set(tenantRef, createdTenant);

      // 1b. Close the join request with the confirmed room.
      if (joinRef) {
        transaction.update(joinRef, {
          status: 'completed',
          tenantId: tenantRef.id,
          bedId: input.bedId,
          roomNumber: bedData.roomNumber,
          bedLabel: bedData.bedLabel,
          closedAt: now,
          updatedAt: now,
        });
      }

      // 2. Mark bed occupied
      transaction.update(bedRef, {
        status: BED_STATUS.OCCUPIED,
        tenantId: tenantRef.id,
        tenantName: input.name.trim(),
        tenantPhone: phoneCleaned,
        updatedAt: now,
      });

      // 3. Store hashed portal token
      transaction.set(portalTokenRef, {
        tokenHash,
        tenantId: tenantRef.id,
        ownerId,
        expiresAt: Timestamp.fromDate(tokenExpiresAt),
        singleUse: false,
        usedAt: null,
        revokedAt: null,
        createdAt: now,
      });

      // 4. Initial deposit ledger entry if deposit was paid at move-in
      if (depositPaid > 0) {
        const depositRef = adminDb.collection('deposits').doc();
        transaction.set(depositRef, {
          id: depositRef.id,
          ownerId,
          tenantId: tenantRef.id,
          type: 'installment',
          amountPaise: depositPaid,
          reason: 'Initial security deposit payment at move-in',
          recordedBy: ownerId,
          createdAt: now,
        });
      }

      // 5. Initial rent record for current period
      // IST billing month — the UTC month is still last month 00:00–05:30 IST on the 1st.
      // First bill: the move-in month when it's in the future (a booking), the
      // current month otherwise — and never due before the resident moves in,
      // so a mid-month joiner isn't "overdue" with late fees on day one.
      const { period: firstPeriod, dueDate: firstDueDate } = firstBillFor(
        getCurrentPeriod(),
        input.moveInDate,
        ownerData.rentDueDay
      );
      const rentAmount = input.initialRentAmountPaise ?? bedData.rentAmountPaise;
      const rentRef = adminDb.collection('rent_records').doc(`${tenantRef.id}_${firstPeriod}`);

      transaction.set(rentRef, {
        id: rentRef.id,
        ownerId,
        propertyId: input.propertyId || bedData.propertyId || ownerId,
        tenantId: tenantRef.id,
        tenantName: input.name.trim(),
        period: firstPeriod,
        roomNumber: bedData.roomNumber, // Snapshotted
        bedLabel: bedData.bedLabel,     // Snapshotted
        lineItems: [{ label: 'Base Rent', amountPaise: rentAmount }],
        prorated: false,
        amountDuePaise: rentAmount,
        amountPaidPaise: 0,
        status: RENT_STATUS.PENDING,
        dueDate: firstDueDate,
        createdAt: now,
        updatedAt: now,
      });
    });

    const appUrl = env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    // Canonical share path is /t/<token> (matches the owner UI copy button and
    // the /t/[token] route); /portal/[token] renders the same view as a legacy alias.
    const portalUrl = `${appUrl}/t/${rawPortalToken}`;

    // Best-effort welcome email — reaches residents who never install the app.
    await residentEmailService.welcome({
      ownerId,
      tenantEmail: createdTenant!.email,
      tenantPhone: createdTenant!.phone,
      residentUid: createdTenant!.residentUid,
      tenantName: createdTenant!.name,
      bedLabel: createdTenant!.bedLabel,
      roomNumber: createdTenant!.roomNumber,
    });

    return {
      tenant: createdTenant!,
      rawPortalToken,
      portalUrl,
    };
  }

  /**
   * One CURRENT stay per resident account (8 Dec 2026): an account may have
   * any number of past stays, but only one stay without a move-out date. A
   * resident switching PGs asks their current PG to record the move-out (which
   * frees the bed and closes the pass at once) before the new PG confirms the
   * room / before linking the new stay. Reads inside the caller's transaction.
   */
  static async assertNoOtherOpenStay(tx: Transaction, residentUid: string, exceptTenantId?: string): Promise<void> {
    const snap = await tx.get(adminDb.collection('tenants').where('residentUid', '==', residentUid).limit(50));
    const open = snap.docs.find((d) => d.id !== exceptTenantId && !d.data().deletedAt && !d.data().moveOutDate);
    if (open) {
      const t = open.data();
      const where = (t.roomNumber ? `room ${t.roomNumber}` : 'another PG');
      throw new AppError(
        409,
        `This resident is still staying at ${where}${t.ownerName ? ` (${t.ownerName}'s PG)` : ''}. That PG must record their move-out first.`,
        'OPEN_STAY_EXISTS'
      );
    }
  }

  /**
   * A resident's rent bills matching `pick`, read BEFORE a transaction (the
   * transaction then re-reads each one). Bills are few per resident; equality
   * filters only, so no composite index is needed.
   */
  private async billRefsFor(
    tenantId: string,
    ownerId: string,
    pick: (r: { period?: string; status?: string; amountPaidPaise?: number; cancelReason?: string }) => boolean
  ) {
    const snap = await adminDb
      .collection('rent_records')
      .where('ownerId', '==', ownerId)
      .where('tenantId', '==', tenantId)
      .limit(240)
      .get();
    return snap.docs.filter((d) => pick(d.data())).map((d) => d.ref);
  }

  /** Still-owed (pending, nothing paid) — the only bills that may be cancelled. */
  private static isCancellable(r: { status?: string; amountPaidPaise?: number }): boolean {
    return r.status === RENT_STATUS.PENDING && !((r.amountPaidPaise ?? 0) > 0);
  }

  /**
   * 7-day reversible soft-delete: frees bed, retains data for undo. Unpaid
   * bills from the current month on are CANCELLED (never deleted) so a removed
   * resident doesn't linger in dues / reminders / "confirm all"; restore
   * re-opens them.
   */
  async softDeleteTenant(tenantId: string, ownerId: string, deletedBy: string) {
    const tenant = await this.getTenant(tenantId, ownerId);
    if (tenant.deletedAt) {
      throw new AppError(400, 'Resident is already deleted');
    }

    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const bedRef = tenant.bedId ? adminDb.collection('beds').doc(tenant.bedId) : null;
    const fromPeriod = getCurrentPeriod();
    const billRefs = await this.billRefsFor(
      tenantId,
      ownerId,
      (r) => (r.period || '') >= fromPeriod && TenantsService.isCancellable(r)
    );

    await adminDb.runTransaction(async (transaction) => {
      // All reads first (Firestore transaction rule).
      const bedDoc = bedRef ? await transaction.get(bedRef) : null;
      const bills = billRefs.length ? await transaction.getAll(...billRefs) : [];
      const now = Timestamp.now();

      // Mark tenant soft-deleted
      transaction.update(tenantRef, {
        deletedAt: now,
        deletedBy,
        updatedAt: now,
      });

      // Free the bed — only if it is still THIS resident's (it may have been
      // re-let after an earlier move-out).
      if (bedRef && bedDoc?.exists && bedDoc.data()?.tenantId === tenantId) {
        transaction.update(bedRef, {
          status: BED_STATUS.VACANT,
          tenantId: null,
          tenantName: null,
          tenantPhone: null,
          updatedAt: now,
        });
      }

      bills.forEach((b) => {
        if (b.exists && TenantsService.isCancellable(b.data()!)) {
          transaction.update(b.ref, {
            status: RENT_STATUS.CANCELLED,
            cancelledAt: now,
            cancelReason: 'resident_removed',
            updatedAt: now,
          });
        }
      });
    });

    return { success: true };
  }

  /**
   * Restores a soft-deleted tenant within 7 days.
   */
  async restoreTenant(tenantId: string, ownerId: string, newBedId?: string) {
    const tenant = await this.getTenant(tenantId, ownerId);
    if (!tenant.deletedAt) {
      throw new AppError(400, 'Tenant is not deleted');
    }

    // Verify 7-day undo window
    const deletedTimeMs = tsToMillis(tenant.deletedAt);
    const daysSinceDelete = (Date.now() - deletedTimeMs) / (1000 * 60 * 60 * 24);
    if (daysSinceDelete > SOFT_DELETE_UNDO_DAYS) {
      throw new AppError(
        400,
        `Cannot restore resident: ${SOFT_DELETE_UNDO_DAYS}-day undo window has expired.`
      );
    }

    const targetBedId = newBedId || tenant.bedId;
    if (!targetBedId) throw new AppError(400, 'Please choose a bed for this resident');
    const bedRef = adminDb.collection('beds').doc(targetBedId);
    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const cancelledRefs = await this.billRefsFor(
      tenantId,
      ownerId,
      (r) => r.status === RENT_STATUS.CANCELLED && r.cancelReason === 'resident_removed'
    );

    await adminDb.runTransaction(async (transaction) => {
      const [bedDoc, tenantDoc] = await Promise.all([
        transaction.get(bedRef),
        transaction.get(tenantRef),
      ]);
      const cancelledBills = cancelledRefs.length ? await transaction.getAll(...cancelledRefs) : [];
      // One current stay per account: a linked resident who has since moved
      // into another PG can't be restored here as well (review fix).
      const linkedUid = tenantDoc.data()?.residentUid as string | undefined;
      if (linkedUid && !tenantDoc.data()?.moveOutDate) await TenantsService.assertNoOtherOpenStay(transaction, linkedUid, tenantId);
      // Same answer for "missing" and "someone else's" — never confirm that
      // another PG's bed id exists (the id is client-supplied).
      if (!bedDoc.exists || bedDoc.data()?.ownerId !== ownerId || bedDoc.data()?.deletedAt) {
        throw new AppError(404, 'Bed not found');
      }
      if (!tenantDoc.exists || !tenantDoc.data()?.deletedAt) {
        throw new AppError(409, 'This resident has already been restored.');
      }

      const bedData = bedDoc.data() as Bed;
      if (bedData.status !== BED_STATUS.VACANT) {
        throw new AppError(409, `Target bed ${bedData.roomNumber}-${bedData.bedLabel} is currently occupied.`);
      }

      transaction.update(bedRef, {
        status: BED_STATUS.OCCUPIED,
        tenantId,
        tenantName: tenant.name,
        tenantPhone: tenant.phone,
        updatedAt: Timestamp.now(),
      });

      transaction.update(tenantRef, {
        bedId: targetBedId,
        roomNumber: bedData.roomNumber,
        bedLabel: bedData.bedLabel,
        deletedAt: null,
        deletedBy: null,
        updatedAt: Timestamp.now(),
      });

      // Undo the soft delete's bill cancellation (append-only: re-open, not re-create).
      cancelledBills.forEach((b) => {
        if (b.exists && b.data()?.status === RENT_STATUS.CANCELLED) {
          transaction.update(b.ref, {
            status: RENT_STATUS.PENDING,
            cancelledAt: null,
            cancelReason: null,
            updatedAt: Timestamp.now(),
          });
        }
      });
    });

    return this.getTenant(tenantId, ownerId);
  }

  /**
   * Official move-out settlement: marks moveOutDate, frees bed, revokes tokens.
   */
  async moveOutTenant(
    tenantId: string,
    ownerId: string,
    params: {
      moveOutDate: string;
      depositDeductionsPaise?: number;
      deductionReason?: string;
      refundPaise?: number;
    }
  ) {
    const tenant = await this.getTenant(tenantId, ownerId);

    // Block double move-out (would create duplicate deduction/refund records).
    // Re-checked inside the transaction below against concurrent requests.
    if (tenant.moveOutDate) {
      throw new AppError(400, 'This resident has already been moved out.');
    }
    const deductions = params.depositDeductionsPaise || 0;
    const refund = params.refundPaise || 0;

    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const bedRef = tenant.bedId ? adminDb.collection('beds').doc(tenant.bedId) : null;
    const now = Timestamp.now();

    // Bills for months that start AFTER the move-out date (the nightly job
    // pre-generates next month's bill from the 1st) are cancelled, never
    // deleted — mirrors `rentBillEligibility` (moved out before period start).
    const moveOutMonth = params.moveOutDate.slice(0, 7);
    const billRefs = await this.billRefsFor(
      tenantId,
      ownerId,
      (r) => (r.period || '') > moveOutMonth && TenantsService.isCancellable(r)
    );

    // Read active portal tokens BEFORE the transaction (Firestore txns can't run
    // queries). They're revoked INSIDE the transaction below so freeing the bed,
    // suspending the tenant, and killing portal access all commit atomically —
    // a crash can no longer leave a moved-out resident with a live portal link.
    const tokensSnap = await adminDb
      .collection('portal_tokens')
      .where('tenantId', '==', tenantId)
      .get();

    await adminDb.runTransaction(async (transaction) => {
      // All reads first (Firestore transaction rule).
      const freshTenant = await transaction.get(tenantRef);
      const bedDoc = bedRef ? await transaction.get(bedRef) : null;
      const bills = billRefs.length ? await transaction.getAll(...billRefs) : [];

      const fresh = freshTenant.data() as Tenant | undefined;
      if (!fresh || fresh.moveOutDate) {
        throw new AppError(400, 'This resident has already been moved out.');
      }
      // Deductions + refund can't exceed the deposit actually held — read
      // inside the transaction so two concurrent settlements can't both pass.
      const depositHeld = fresh.depositPaidPaise ?? fresh.securityDepositPaise ?? 0;
      if (deductions + refund > depositHeld) {
        throw new AppError(
          400,
          `Deductions + refund (₹${Math.round((deductions + refund) / 100)}) exceed the deposit on file (₹${Math.round(
            depositHeld / 100
          )}).`
        );
      }

      // 1. Free the bed — only if it is still this resident's.
      if (bedRef && bedDoc?.exists && bedDoc.data()?.tenantId === tenantId) {
        transaction.update(bedRef, {
          status: BED_STATUS.VACANT,
          tenantId: null,
          tenantName: null,
          tenantPhone: null,
          updatedAt: now,
        });
      }

      // 2. Update tenant status; the settled amounts leave the held deposit.
      transaction.update(tenantRef, {
        moveOutDate: params.moveOutDate,
        accountStatus: ACCOUNT_STATUS.SUSPENDED,
        ...(deductions + refund > 0
          ? { depositPaidPaise: Math.max(0, depositHeld - deductions - refund) }
          : {}),
        updatedAt: now,
      });

      // 2b. Cancel bills for months after the move-out (still unpaid only).
      bills.forEach((b) => {
        if (b.exists && TenantsService.isCancellable(b.data()!)) {
          transaction.update(b.ref, {
            status: RENT_STATUS.CANCELLED,
            cancelledAt: now,
            cancelReason: 'moved_out',
            updatedAt: now,
          });
        }
      });

      // 3. Record deposit deduction if any
      if (params.depositDeductionsPaise && params.depositDeductionsPaise > 0) {
        const deductionRef = adminDb.collection('deposits').doc();
        transaction.set(deductionRef, {
          id: deductionRef.id,
          ownerId,
          propertyId: tenant.propertyId || ownerId,
          tenantId,
          type: 'deduction',
          amountPaise: params.depositDeductionsPaise,
          reason: params.deductionReason || 'Move-out damage/notice deduction',
          recordedBy: ownerId,
          createdAt: now,
        });
      }

      // 4. Record deposit refund if any — starts as a pending obligation that
      //    the owner later marks 'issued' once actually paid out.
      if (params.refundPaise && params.refundPaise > 0) {
        const refundRef = adminDb.collection('deposits').doc();
        transaction.set(refundRef, {
          id: refundRef.id,
          ownerId,
          propertyId: tenant.propertyId || ownerId,
          tenantId,
          tenantName: tenant.name,
          type: 'refund',
          amountPaise: params.refundPaise,
          reason: 'Security deposit final refund',
          refundStatus: 'pending',
          recordedBy: ownerId,
          createdAt: now,
        });
      }

      // 5. Revoke all active portal tokens — atomically with the move-out.
      tokensSnap.docs.forEach((doc) => {
        transaction.update(doc.ref, { revokedAt: now });
      });
    });

    // 6. Owner-facing notification with the settlement summary, so the owner
    //    has a record (and can share a refund/deduction breakdown with the
    //    tenant — the UI builds a WhatsApp message from this).
    const refundPaise = params.refundPaise || 0;
    const deductionsPaise = params.depositDeductionsPaise || 0;
    const moveOutMessage = `Move-out settled for ${tenant.name} (Bed ${
      tenant.bedLabel || ''
    }). Refund ₹${Math.round(refundPaise / 100)}, deductions ₹${Math.round(deductionsPaise / 100)}.`;
    const notifRef = adminDb.collection('owner_notifications').doc();
    await notifRef.set({
      id: notifRef.id,
      ownerId,
      type: 'moveout',
      message: moveOutMessage,
      status: 'unread',
      createdAt: now,
    });

    // Dual-write to the in-app notification center (best-effort).
    await userNotificationsService.createForUser(ownerId, 'owner', {
      type: 'moveout',
      title: 'Move-out settled',
      body: moveOutMessage,
      url: '/tenants',
      ownerId,
      metadata: { tenantId: tenant.id },
    });

    // Months paid in ADVANCE for after the move-out stay paid (never deleted
    // or silently cancelled) — tell the owner what to refund.
    const prepaid = (
      await adminDb.collection('rent_records').where('ownerId', '==', ownerId).where('tenantId', '==', tenantId).limit(240).get()
    ).docs
      .map((d) => d.data())
      // Fully OR partly paid (part payment = still pending with money in).
      .filter((r) => (r.period || '') > moveOutMonth && r.status !== RENT_STATUS.CANCELLED && ((r.amountPaidPaise as number) || 0) > 0);

    return {
      success: true,
      settlement: {
        tenantName: tenant.name,
        tenantPhone: tenant.phone,
        bedLabel: tenant.bedLabel || '',
        moveOutDate: params.moveOutDate,
        refundPaise,
        deductionsPaise,
        deductionReason: params.deductionReason || '',
        /** Paid-in-advance months after the move-out: refund these to the resident. */
        prepaidAfterMoveOut: {
          months: prepaid.map((r) => r.period as string).sort(),
          amountPaise: prepaid.reduce((sum, r) => sum + ((r.amountPaidPaise as number) || 0), 0),
        },
      },
    };
  }

  /**
   * Move a resident to another bed — same stay, no move-out (scale audit F1,
   * 8 Dec 2026). Shifting rooms ("101 → 204", "3-sharing → 2-sharing") is the
   * commonest PG change; before this it meant move-out + re-add, which broke the
   * resident's linked account, pass link, deposit and bill history.
   *
   * One transaction: the old bed is freed, the new (vacant, same owner, any of
   * the owner's PGs) is taken, the stay points at it with the agreed rent, and
   * every FUTURE bill not yet paid follows (room + amount). Past and current
   * bills are history and stay as they were. Each move is appended to
   * `transferHistory` and the audit log.
   */
  async transferTenant(
    tenantId: string,
    ownerId: string,
    params: { newBedId: string; rentAmountPaise?: number; reason?: string; actorUid: string }
  ): Promise<{ tenantId: string; bedId: string; roomNumber: string; bedLabel: string; rentAmountPaise: number }> {
    const tenant = await this.getTenant(tenantId, ownerId);
    if (tenant.deletedAt) throw new AppError(400, 'This resident was removed — restore them first.');
    if (tenant.moveOutDate) throw new AppError(400, 'This resident has moved out.');
    if (tenant.bedId === params.newBedId) throw new AppError(400, 'The resident is already in this bed.');

    const currentPeriod = getCurrentPeriod();
    const futureBills = await this.billRefsFor(
      tenantId,
      ownerId,
      (r) => (r.period || '') > currentPeriod && TenantsService.isCancellable(r)
    );
    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const oldBedRef = tenant.bedId ? adminDb.collection('beds').doc(tenant.bedId) : null;
    const newBedRef = adminDb.collection('beds').doc(params.newBedId);
    const now = Timestamp.now();
    let out = { tenantId, bedId: params.newBedId, roomNumber: '', bedLabel: '', rentAmountPaise: 0 };

    await adminDb.runTransaction(async (tx) => {
      const [freshSnap, newBedSnap, oldBedSnap] = await Promise.all([
        tx.get(tenantRef),
        tx.get(newBedRef),
        oldBedRef ? tx.get(oldBedRef) : Promise.resolve(null),
      ]);
      const bills = futureBills.length ? await tx.getAll(...futureBills) : [];

      const fresh = freshSnap.data() as Tenant | undefined;
      if (!fresh || fresh.ownerId !== ownerId || fresh.deletedAt || fresh.moveOutDate) {
        throw new AppError(409, 'This resident changed meanwhile — refresh and try again.');
      }
      const newBed = newBedSnap.data() as Bed | undefined;
      if (!newBedSnap.exists || !newBed || newBed.ownerId !== ownerId || newBed.deletedAt) {
        throw new AppError(404, 'Bed not found');
      }
      if (newBed.status !== BED_STATUS.VACANT) {
        throw new AppError(409, `Bed ${newBed.roomNumber}-${newBed.bedLabel} is not vacant.`);
      }
      const rent = params.rentAmountPaise ?? newBed.rentAmountPaise;
      if (!rent || rent <= 0) throw new AppError(400, 'Enter the monthly rent for the new bed.');
      const rentBefore = rentForPeriod(fresh, currentPeriod) ?? (oldBedSnap?.data()?.rentAmountPaise as number | undefined) ?? null;

      // 1. Free the old bed — only if it is still this resident's.
      if (oldBedRef && oldBedSnap?.exists && oldBedSnap.data()?.tenantId === tenantId) {
        tx.update(oldBedRef, { status: BED_STATUS.VACANT, tenantId: null, tenantName: null, tenantPhone: null, updatedAt: now });
      }
      // 2. Take the new bed.
      tx.update(newBedRef, {
        status: BED_STATUS.OCCUPIED,
        tenantId,
        tenantName: fresh.name,
        tenantPhone: fresh.phone ?? null,
        updatedAt: now,
      });
      // 3. The stay follows (updatedAt also lets the nightly bill job see it).
      const move = {
        fromBedId: tenant.bedId || null,
        fromRoom: tenant.roomNumber || null,
        fromBedLabel: tenant.bedLabel || null,
        toBedId: params.newBedId,
        toRoom: newBed.roomNumber,
        toBedLabel: newBed.bedLabel,
        rentBeforePaise: rentBefore,
        rentAfterPaise: rent,
        reason: params.reason || null,
        by: params.actorUid,
        at: now,
      };
      tx.update(tenantRef, {
        bedId: params.newBedId,
        roomNumber: newBed.roomNumber,
        bedLabel: newBed.bedLabel,
        propertyId: newBed.propertyId || ownerId,
        rentAmountPaise: rent,
        // The rent agreed for the new bed replaces any pending revision.
        scheduledRent: null,
        rentHistory: [
          ...(fresh.rentHistory ?? []),
          { kind: 'transfer', fromPaise: rentBefore, toPaise: rent, effectivePeriod: addMonths(currentPeriod, 1), reason: params.reason || null, by: params.actorUid, at: now.toDate().toISOString() },
        ].slice(-100),
        transferHistory: [...(((fresh as unknown as { transferHistory?: unknown[] }).transferHistory) ?? []), move].slice(-50),
        updatedAt: now,
      });
      // 4. Unpaid future bills follow the new bed and rent.
      for (const b of bills) {
        if (!b.exists || !TenantsService.isCancellable(b.data()!)) continue;
        tx.update(b.ref, {
          bedId: params.newBedId,
          roomNumber: newBed.roomNumber,
          bedLabel: newBed.bedLabel,
          propertyId: newBed.propertyId || ownerId,
          // Only the rent line changes; utility shares etc. stay on the bill.
          ...withBaseRent(b.data()!, rent),
          updatedAt: now,
        });
      }
      tx.set(adminDb.collection('audit_logs').doc(), {
        actorUid: params.actorUid,
        actorRole: params.actorUid === ownerId ? 'owner' : 'staff',
        action: 'transfer_tenant',
        targetType: 'tenant',
        targetId: tenantId,
        ownerId,
        ...move,
        createdAt: now,
      });
      out = { tenantId, bedId: params.newBedId, roomNumber: newBed.roomNumber, bedLabel: newBed.bedLabel, rentAmountPaise: rent };
    });

    return out;
  }

  /**
   * Rent revision (roadmap, 8 Dec 2026): the resident's rent becomes
   * `amountPaise` from `effectivePeriod` (this month up to 12 months ahead).
   *  - From this month: the stay's rent changes now.
   *  - From a later month: stored as `scheduledRent`; the nightly bill job uses
   *    it from that month on (lib/rentPlan.ts `rentForPeriod`).
   * Bills of that month onward that are still fully unpaid get the new rent
   * (only their rent line; utility shares stay). Paid / part-paid bills are
   * history and are left alone — returned as `keptBills` so the UI can say so.
   * Logged in `rentHistory` + `audit_logs`.
   */
  async reviseRent(
    tenantId: string,
    ownerId: string,
    params: { amountPaise: number; effectivePeriod: string; reason?: string; actorUid: string }
  ): Promise<{ effectivePeriod: string; amountPaise: number; scheduled: boolean; updatedBills: number; keptBills: number }> {
    const current = getCurrentPeriod();
    const { amountPaise, effectivePeriod } = params;
    if (!PERIOD_RE.test(effectivePeriod)) throw new AppError(400, 'Pick the month the new rent starts');
    if (effectivePeriod < current) throw new AppError(400, 'A new rent can start this month or later — past bills are not changed.');
    if (effectivePeriod > addMonths(current, 12)) throw new AppError(400, 'A new rent can be set up to 12 months ahead.');
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new AppError(400, 'Enter a rent above ₹0');

    const tenant = await this.getTenant(tenantId, ownerId);
    if (tenant.deletedAt || tenant.moveOutDate) throw new AppError(400, 'This resident is not living here any more.');

    // Bills that may change: from the new start month, or from a still-pending
    // earlier schedule this one replaces (those months go back to the current rent).
    const pendingOld = tenant.scheduledRent && tenant.scheduledRent.effectivePeriod > current ? tenant.scheduledRent.effectivePeriod : null;
    const fromPeriod = pendingOld && pendingOld < effectivePeriod ? pendingOld : effectivePeriod;
    const billRefs = await this.billRefsFor(tenantId, ownerId, (r) => (r.period || '') >= fromPeriod && r.status !== RENT_STATUS.CANCELLED);
    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const now = Timestamp.now();
    const scheduled = effectivePeriod > current;
    let updatedBills = 0;
    let keptBills = 0;

    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(tenantRef);
      const bills = billRefs.length ? await tx.getAll(...billRefs) : [];
      const fresh = snap.data() as Tenant | undefined;
      if (!fresh || fresh.ownerId !== ownerId || fresh.deletedAt || fresh.moveOutDate) {
        throw new AppError(409, 'This resident changed meanwhile — refresh and try again.');
      }
      // A stored schedule that has ALREADY started is the rent in force now:
      // fold it in before storing the new one (replacing it silently dropped it).
      const old = fresh.scheduledRent ?? null;
      const oldStarted = !!old && old.effectivePeriod <= current;
      const base = oldStarted ? old!.amountPaise : fresh.rentAmountPaise ?? null;
      const replacedPending = old && !oldStarted ? old : null;
      const before = rentForPeriod(fresh, effectivePeriod) ?? null;
      tx.update(tenantRef, {
        ...(scheduled
          ? {
              scheduledRent: { effectivePeriod, amountPaise },
              ...(oldStarted && base ? { rentAmountPaise: base, monthlyRent: Math.round(base / 100) } : {}),
            }
          : { rentAmountPaise: amountPaise, monthlyRent: Math.round(amountPaise / 100), scheduledRent: null }),
        rentHistory: [
          ...(fresh.rentHistory ?? []),
          { kind: 'revision', fromPaise: before, toPaise: amountPaise, effectivePeriod, reason: params.reason || null, by: params.actorUid, at: now.toDate().toISOString() },
        ].slice(-100),
        updatedAt: now,
      });
      for (const b of bills) {
        if (!b.exists) continue;
        const bill = b.data()!;
        const period = (bill.period as string) || '';
        // New rent from its start month; months a replaced pending schedule had
        // raised go back to the rent in force (base).
        const target = period >= effectivePeriod ? amountPaise : replacedPending && period >= replacedPending.effectivePeriod ? base : null;
        if (!target) continue;
        if (!TenantsService.isCancellable(bill)) {
          if (period >= effectivePeriod) keptBills++;
          continue;
        }
        tx.update(b.ref, { ...withBaseRent(bill, target), updatedAt: now });
        updatedBills++;
      }
      tx.set(adminDb.collection('audit_logs').doc(), {
        actorUid: params.actorUid,
        actorRole: params.actorUid === ownerId ? 'owner' : 'staff',
        action: 'revise_rent',
        targetType: 'tenant',
        targetId: tenantId,
        ownerId,
        fromPaise: before,
        toPaise: amountPaise,
        effectivePeriod,
        reason: params.reason || null,
        createdAt: now,
      });
    });

    return { effectivePeriod, amountPaise, scheduled, updatedBills, keptBills };
  }
}

export const tenantsService = new TenantsService();
