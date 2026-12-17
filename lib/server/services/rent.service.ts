import 'server-only';
import { adminDb } from '../firebase-admin';
import { RentRecord, LineItem, Tenant } from '@/types';
import { addMonths, PERIOD_RE, periodLabel, rentForPeriod } from '@/lib/rentPlan';
import { AppError } from '../api/withErrorHandler';
import { RENT_STATUS, RentStatus } from '@/lib/constants/status';
import { MAX_LIST_LIMIT } from '@/lib/constants/limits';
import { smsService } from './sms.service';
import { emailService } from './email.service';
import { recordEvent } from './systemLogs.service';
import { residentsService } from './residents.service';
import { pushService } from './push.service';
import { userNotificationsService } from './userNotifications.service';
import { residentEmailService } from './residentEmail.service';
import { brandedEmail, escapeHtml } from '../email/brandedEmail';
import { sendFromOwnerGmail } from './gmail.service';
import { errorMessage, formatCurrency, getCurrentPeriod, rentDueDate, tsToMillis } from '@/lib/utils';
import { hashUtr } from '../security/tokens';
import { Timestamp, Transaction, DocumentReference } from 'firebase-admin/firestore';

// Minimum gap between two email reminders for the SAME rent record. Guards
// against accidental duplicate sends (double-click, retry, bulk re-run) while
// still letting an owner legitimately re-remind the next day.
export const REMINDER_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours

/**
 * Whether a rent reminder may be sent now given when it was last reminded.
 * Returns `false` (throttled) when the previous reminder is within `cooldownMs`.
 * A `cooldownMs` of 0 always allows the send (explicit resend). Pure — unit-tested.
 */
export function canSendReminder(
  lastRemindedAt: RentRecord['lastRemindedAt'],
  now: number,
  cooldownMs: number = REMINDER_COOLDOWN_MS
): boolean {
  if (cooldownMs <= 0) return true;
  const lastMs = tsToMillis(lastRemindedAt);
  if (lastMs <= 0) return true;
  return now - lastMs >= cooldownMs;
}

export interface CreateRentRecordInput {
  tenantId: string;
  period: string; // YYYY-MM
  lineItems: LineItem[];
  dueDate: string;
  prorated?: boolean;
}

export class RentService {
  async listRentRecords(
    ownerId: string,
    period?: string,
    status?: RentStatus,
    limitCount = 50,
    startAfterId?: string
  ): Promise<RentRecord[]> {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);
    let q = adminDb
      .collection('rent_records')
      .where('ownerId', '==', ownerId);

    if (period) {
      q = q.where('period', '==', period);
    }
    if (status) {
      q = q.where('status', '==', status);
    }

    q = q.orderBy('dueDate', 'asc').limit(safeLimit);

    if (startAfterId) {
      const cursor = await adminDb.collection('rent_records').doc(startAfterId).get();
      if (cursor.exists) {
        q = q.startAfter(cursor);
      }
    }

    const snap = await q.get();
    return snap.docs.map((d) => ({ ...d.data(), id: d.id } as RentRecord));
  }

  /**
   * Defaulter / aging report: unpaid (pending/verify) records for an owner,
   * annotated with days overdue and an accrued late fee based on the owner's
   * configured `lateFeePerDayPaise` / `lateFeeGraceDays`. Ordered by most
   * overdue first. `todayIso` is passed in (YYYY-MM-DD) so the computation is
   * deterministic/testable and avoids `Date.now()` ambiguity.
   */
  async getDefaulters(
    ownerId: string,
    todayIso: string,
    limitCount = 100
  ): Promise<
    Array<
      RentRecord & {
        daysOverdue: number;
        lateFeePaise: number;
        outstandingPaise: number;
      }
    >
  > {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);

    const ownerDoc = await adminDb.collection('owners').doc(ownerId).get();
    const lateFeePerDayPaise = (ownerDoc.data()?.lateFeePerDayPaise as number) || 0;
    const graceDays = (ownerDoc.data()?.lateFeeGraceDays as number) || 0;

    const snap = await adminDb
      .collection('rent_records')
      .where('ownerId', '==', ownerId)
      .where('status', 'in', [RENT_STATUS.PENDING, RENT_STATUS.VERIFY])
      // Only bills whose due date has passed, OLDEST first, so the limit keeps
      // the longest-standing debts (index: ownerId, status, dueDate).
      .where('dueDate', '<=', todayIso)
      .orderBy('dueDate', 'asc')
      .limit(safeLimit)
      .get();

    const today = Date.parse(`${todayIso}T00:00:00Z`);

    const rows = snap.docs
      .map((d) => ({ ...d.data(), id: d.id } as RentRecord))
      .map((r) => {
        const dueMs = r.dueDate ? Date.parse(`${r.dueDate}T00:00:00Z`) : today;
        const rawDays = Math.floor((today - dueMs) / (24 * 60 * 60 * 1000));
        const daysOverdue = Math.max(0, rawDays);
        const chargeableDays = Math.max(0, daysOverdue - graceDays);
        const lateFeePaise = chargeableDays * lateFeePerDayPaise;
        const due = r.amountDuePaise ?? 0;
        const paid = r.amountPaidPaise ?? 0;
        const outstandingPaise = Math.max(0, due - paid) + lateFeePaise;
        return { ...r, daysOverdue, lateFeePaise, outstandingPaise };
      })
      // Overdue = past its due date AND something still unpaid. A bill that
      // isn't due yet (next month's pre-generated roll) is never "overdue".
      .filter((r) => r.daysOverdue > 0 && (r.amountDuePaise ?? 0) > (r.amountPaidPaise ?? 0))
      .sort((a, b) => b.daysOverdue - a.daysOverdue);

    return rows;
  }

  async getRentRecord(recordId: string, ownerId: string): Promise<RentRecord> {
    const doc = await adminDb.collection('rent_records').doc(recordId).get();
    if (!doc.exists) {
      throw new AppError(404, 'Rent record not found');
    }
    const data = doc.data() as RentRecord;
    if (data.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized rent record access');
    }
    return { ...data, id: doc.id };
  }

  async createRentRecord(ownerId: string, input: CreateRentRecordInput): Promise<RentRecord> {
    const tenantDoc = await adminDb.collection('tenants').doc(input.tenantId).get();
    if (!tenantDoc.exists) {
      throw new AppError(404, 'Tenant not found');
    }

    const tenantData = tenantDoc.data()!;
    if (tenantData.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized tenant access');
    }
    if (tenantData.deletedAt) {
      throw new AppError(400, 'Cannot generate rent for a deleted tenant');
    }

    // Deterministic doc ID prevents duplicate generation
    const docId = `${input.tenantId}_${input.period}`;
    const recordRef = adminDb.collection('rent_records').doc(docId);

    const existing = await recordRef.get();
    if (existing.exists) {
      throw new AppError(409, `Rent record for ${input.period} already exists`);
    }

    const totalAmountPaise = input.lineItems.reduce((acc, item) => acc + item.amountPaise, 0);
    const now = Timestamp.now();

    const newRecord: RentRecord = {
      id: docId,
      ownerId,
      propertyId: tenantData.propertyId || ownerId,
      tenantId: input.tenantId,
      tenantName: tenantData.name,
      period: input.period,
      roomNumber: tenantData.roomNumber || 'Unknown', // Snapshotted
      bedLabel: tenantData.bedLabel || 'Bed',         // Snapshotted
      lineItems: input.lineItems,
      prorated: input.prorated || false,
      amountDuePaise: totalAmountPaise,
      amountPaidPaise: 0,
      status: RENT_STATUS.PENDING,
      dueDate: input.dueDate,
      createdAt: now,
      updatedAt: now,
    };

    await recordRef.set(newRecord);
    return newRecord;
  }

  /**
   * Allocate the next per-property receipt sequence inside a transaction.
   * Uses properties/{propertyId}.nextReceiptSeq when that doc exists; otherwise
   * falls back to the owner doc's nextReceiptSeq (backward compatibility for the
   * primary property before its property doc is materialized).
   *
   * IMPORTANT: all reads happen before any write (Firestore transaction rule).
   */
  private async nextReceiptSeqInTxn(
    transaction: Transaction,
    ownerId: string,
    propertyId: string,
    ownerRef: DocumentReference,
    now: Timestamp,
    /** Reserve this many consecutive numbers; the FIRST is returned. */
    count = 1
  ): Promise<number> {
    const propertyRef = adminDb.collection('properties').doc(propertyId);
    const propertyDoc = await transaction.get(propertyRef);

    if (propertyDoc.exists) {
      const first = (propertyDoc.data()?.nextReceiptSeq ?? 0) + 1;
      transaction.update(propertyRef, { nextReceiptSeq: first + count - 1, updatedAt: now });
      return first;
    }

    // Legacy fallback: counter on the owner doc.
    const ownerDoc = await transaction.get(ownerRef);
    if (!ownerDoc.exists) throw new AppError(404, 'Owner profile not found');
    const first = (ownerDoc.data()?.nextReceiptSeq ?? 0) + 1;
    transaction.update(ownerRef, { nextReceiptSeq: first + count - 1, updatedAt: now });
    return first;
  }

  /**
   * Advance rent (roadmap, 8 Dec 2026): the resident pays `months` months at
   * once. Starting at `fromPeriod` (default: the first month from now that
   * isn't paid yet), each month gets a PAID bill with its own receipt number —
   * an existing unpaid bill is settled, a month not billed yet is created
   * already paid (`prepaid: true`; the nightly job then skips it). Already-paid
   * months are skipped, so N months are always N new receipts. One
   * transaction: all months or none. A scheduled rent revision is respected.
   * Moving out later leaves these bills paid — the move-out result reports
   * them so the owner can refund.
   */
  async recordAdvance(
    ownerId: string,
    tenantId: string,
    params: { months: number; fromPeriod?: string; paymentReference?: string; actorUid: string; idempotencyKey?: string }
  ): Promise<{ periods: string[]; totalPaise: number; firstReceipt: number }> {
    // A retried request (same key) returns the first result instead of paying
    // another N months (review fix). Keys expire after 7 days (cleanup cron).
    const idemRef = params.idempotencyKey
      ? adminDb.collection('idempotency_keys').doc(`advance_${ownerId}_${tenantId}_${params.idempotencyKey}`)
      : null;
    if (idemRef) {
      const prior = (await idemRef.get()).data();
      if (prior?.result) return prior.result as { periods: string[]; totalPaise: number; firstReceipt: number };
    }
    const months = Math.floor(params.months);
    if (!(months >= 1 && months <= 12)) throw new AppError(400, 'Advance can be 1 to 12 months');
    const current = getCurrentPeriod();
    if (params.fromPeriod && (!PERIOD_RE.test(params.fromPeriod) || params.fromPeriod < current)) {
      throw new AppError(400, 'Advance starts this month or later');
    }

    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const tenantSnap = await tenantRef.get();
    const tenant = tenantSnap.data() as Tenant | undefined;
    if (!tenant || tenant.ownerId !== ownerId) throw new AppError(404, 'Resident not found');
    if (tenant.deletedAt || tenant.moveOutDate) throw new AppError(400, 'This resident is not living here any more.');

    // Which months: from the start, skipping months already paid.
    const billsSnap = await adminDb
      .collection('rent_records')
      .where('ownerId', '==', ownerId)
      .where('tenantId', '==', tenantId)
      .limit(240)
      .get();
    const byPeriod = new Map(billsSnap.docs.map((d) => [d.data().period as string, d.data() as RentRecord]));
    let p = params.fromPeriod ?? current;
    const periods: string[] = [];
    for (let guard = 0; periods.length < months && guard < 36; guard++, p = addMonths(p, 1)) {
      const b = byPeriod.get(p);
      if (b?.status === RENT_STATUS.PAID) continue;
      if (b?.status === RENT_STATUS.CANCELLED) throw new AppError(400, `The ${periodLabel(p)} bill was cancelled — record that month separately.`);
      if (b?.status === RENT_STATUS.VERIFY) throw new AppError(400, `The resident already reported a payment for ${periodLabel(p)} — confirm or reject it first.`);
      periods.push(p);
    }
    if (periods.length < months) throw new AppError(400, 'Could not find enough unpaid months.');
    if (periods[periods.length - 1] > addMonths(current, 24)) throw new AppError(400, 'Advance can cover up to 24 months ahead.');

    const ownerRef = adminDb.collection('owners').doc(ownerId);
    const propertyId = tenant.propertyId || ownerId;
    const refs = periods.map((per) => adminDb.collection('rent_records').doc(`${tenantId}_${per}`));
    const now = Timestamp.now();
    let totalPaise = 0;
    let firstReceipt = 0;
    let replayed: { periods: string[]; totalPaise: number; firstReceipt: number } | null = null;

    await adminDb.runTransaction(async (tx) => {
      // All reads first.
      const [freshSnap, ownerSnap, idemSnap, ...billSnaps] = await Promise.all([
        tx.get(tenantRef),
        tx.get(ownerRef),
        idemRef ? tx.get(idemRef) : Promise.resolve(null),
        ...refs.map((r) => tx.get(r)),
      ]);
      if (idemSnap?.exists) {
        replayed = idemSnap.data()?.result ?? null;
        return; // same request already recorded — no writes
      }
      const fresh = freshSnap.data() as Tenant | undefined;
      if (!fresh || fresh.deletedAt || fresh.moveOutDate) throw new AppError(409, 'This resident changed meanwhile — refresh and try again.');
      // Reserve receipt numbers only for months that need a NEW one (a bill
      // re-opened after a reversal keeps its receipt) — no gaps in the sequence.
      const needNew = billSnaps.filter((b) => !b.exists || (b.data() as RentRecord).receiptNumber == null).length;
      const firstNew = needNew > 0 ? await this.nextReceiptSeqInTxn(tx, ownerId, propertyId, ownerRef, now, needNew) : 0;
      let nextNew = firstNew;
      const dueDay = ownerSnap.data()?.rentDueDay as number | undefined;
      totalPaise = 0;

      periods.forEach((per, i) => {
        const snap = billSnaps[i];
        const existingReceipt = snap.exists ? (snap.data() as RentRecord).receiptNumber : undefined;
        const receiptNumber = existingReceipt ?? nextNew++;
        // The caption shows the first NEW receipt ("REC-x onwards"); only when
        // every month kept its old receipt does it fall back to the first one.
        if (i === 0) firstReceipt = needNew > 0 ? firstNew : receiptNumber;
        const reference = params.paymentReference?.trim() || `Advance (${periods.length} months)`;
        if (snap.exists) {
          const bill = snap.data() as RentRecord;
          if (bill.status !== RENT_STATUS.PENDING) throw new AppError(409, `${periodLabel(per)} changed meanwhile — refresh and try again.`);
          const due = bill.amountDuePaise ?? 0;
          totalPaise += due - (bill.amountPaidPaise ?? 0);
          tx.update(snap.ref, {
            status: RENT_STATUS.PAID,
            amountPaidPaise: due,
            paidBeforeSettlePaise: bill.amountPaidPaise ?? 0,
            receiptNumber,
            paymentReference: reference,
            prepaid: per > current,
            confirmedAt: now,
            confirmedBy: params.actorUid,
            updatedAt: now,
          });
        } else {
          const rent = rentForPeriod(fresh, per);
          if (!rent) throw new AppError(400, 'Set this resident’s monthly rent first.');
          totalPaise += rent;
          tx.set(snap.ref, {
            id: snap.ref.id,
            ownerId,
            propertyId,
            tenantId,
            tenantName: fresh.name,
            bedId: fresh.bedId || null,
            period: per,
            roomNumber: fresh.roomNumber || 'Unknown',
            bedLabel: fresh.bedLabel || 'Bed',
            lineItems: [{ label: 'Base Rent', amountPaise: rent }],
            prorated: false,
            amountDuePaise: rent,
            amountPaidPaise: rent,
            paidBeforeSettlePaise: 0,
            status: RENT_STATUS.PAID,
            prepaid: true,
            receiptNumber,
            paymentReference: reference,
            dueDate: rentDueDate(per, dueDay),
            confirmedAt: now,
            confirmedBy: params.actorUid,
            createdAt: now,
            updatedAt: now,
          });
        }
      });
      tx.set(adminDb.collection('audit_logs').doc(), {
        actorUid: params.actorUid,
        actorRole: params.actorUid === ownerId ? 'owner' : 'staff',
        action: 'advance_rent',
        targetType: 'tenant',
        targetId: tenantId,
        ownerId,
        periods,
        amountPaise: totalPaise,
        firstReceipt,
        createdAt: now,
      });
      if (idemRef) {
        tx.set(idemRef, {
          result: { periods, totalPaise, firstReceipt },
          createdAt: now,
          expiresAt: Timestamp.fromMillis(now.toMillis() + 7 * 24 * 60 * 60 * 1000),
        });
      }
    });

    if (replayed) return replayed;
    await recordEvent({
      category: 'payment',
      message: `Advance rent: ${periods.length} month(s) ${periodLabel(periods[0])}–${periodLabel(periods[periods.length - 1])} for ${tenant.name || 'resident'}`,
      ownerId,
      actorUid: params.actorUid,
      targetId: tenantId,
      amountPaise: totalPaise,
    });
    return { periods, totalPaise, firstReceipt };
  }

  /**
   * Confirms payment receipt: assigns atomic receiptNumber via nextReceiptSeq,
   * sets amountPaidPaise = amountDuePaise, transitions to 'paid'.
   */
  async confirmRent(
    ownerId: string,
    recordId: string,
    confirmedBy: string,
    params: {
      paymentReference?: string;
      /** Used only when the record has no reference yet (bulk confirm must not
       *  overwrite the resident's own UTR with a generic label). */
      fallbackReference?: string;
      skipNotify?: boolean;
    } = {}
  ): Promise<RentRecord> {
    const recordRef = adminDb.collection('rent_records').doc(recordId);
    const ownerRef = adminDb.collection('owners').doc(ownerId);
    const now = Timestamp.now();

    let updatedRecord: RentRecord;

    await adminDb.runTransaction(async (transaction) => {
      const recordDoc = await transaction.get(recordRef);
      if (!recordDoc.exists) {
        throw new AppError(404, 'Rent record not found');
      }

      const recordData = recordDoc.data() as RentRecord;
      if (recordData.ownerId !== ownerId) {
        throw new AppError(403, 'Unauthorized');
      }

      if (recordData.status === RENT_STATUS.PAID) {
        throw new AppError(400, 'This rent record is already verified and marked paid');
      }
      if (recordData.status === RENT_STATUS.CANCELLED) {
        throw new AppError(400, 'This bill was cancelled (the resident had moved out), so it cannot be marked paid.');
      }

      // Receipt numbers are PER PROPERTY. The counter lives on the
      // properties/{propertyId} doc; for legacy data without a materialized
      // property doc we fall back to the owner's nextReceiptSeq (primary
      // property == ownerId), keeping single-PG owners working unchanged.
      // A bill re-opened after it was paid (e.g. a utility share added) keeps
      // the receipt number the resident already holds — never orphan it.
      const nextSeq =
        recordData.receiptNumber ??
        (await this.nextReceiptSeqInTxn(
          transaction,
          ownerId,
          recordData.propertyId || ownerId,
          ownerRef,
          now
        ));

      // Update rent record
      const updatePayload: Partial<RentRecord> = {
        status: RENT_STATUS.PAID,
        amountPaidPaise: recordData.amountDuePaise,
        // What was already paid before this settlement — a reversal restores
        // exactly this, so earlier part-payments are never wiped.
        paidBeforeSettlePaise: recordData.amountPaidPaise ?? 0,
        receiptNumber: nextSeq,
        confirmedAt: now,
        confirmedBy,
        updatedAt: now,
      };

      if (params.paymentReference) {
        updatePayload.paymentReference = params.paymentReference;
      } else if (params.fallbackReference && !recordData.paymentReference) {
        updatePayload.paymentReference = params.fallbackReference;
      }

      transaction.update(recordRef, updatePayload);

      updatedRecord = {
        ...recordData,
        ...updatePayload,
      };
    });

    await recordEvent({
      category: 'payment',
      message: `Rent confirmed for ${updatedRecord!.tenantName || 'tenant'} (${updatedRecord!.period}) · receipt REC-${String(
        updatedRecord!.receiptNumber
      ).padStart(5, '0')}`,
      ownerId,
      actorUid: confirmedBy,
      targetId: recordId,
      amountPaise: updatedRecord!.amountDuePaise,
    });

    // Bulk confirm fans out notifications itself (in parallel) to avoid a serial
    // per-record email pile-up timing the request out.
    if (!params.skipNotify) await this.notifyResidentPaid(updatedRecord!);

    return updatedRecord!;
  }

  /**
   * Best-effort push to the resident's device(s) that their rent was marked paid.
   * No-ops if the tenant has no registered resident account or push isn't set up.
   * Never throws — a notification failure must not fail the payment flow.
   */
  private async notifyResidentPaid(record: RentRecord): Promise<void> {
    try {
      const tenantSnap = await adminDb.collection('tenants').doc(record.tenantId).get();
      const tenant = tenantSnap.data() as
        | { phone?: string; email?: string; name?: string; residentUid?: string }
        | undefined;
      const phone = tenant?.phone;
      const title = 'Rent payment confirmed';
      const body = `Your rent for ${record.period} has been marked paid. Receipt REC-${String(
        record.receiptNumber
      ).padStart(5, '0')}.`;

      // Email works even for residents who never installed the app (the reliable
      // fallback channel) — not gated on a registered account.
      await residentEmailService.rentConfirmed({
        ownerId: record.ownerId,
        tenantEmail: tenant?.email,
        tenantPhone: phone,
        residentUid: tenant?.residentUid,
        tenantName: tenant?.name || record.tenantName || 'Resident',
        period: record.period || '',
        receiptNumber: record.receiptNumber,
        amountRupees: Math.round((record.amountDuePaise ?? 0) / 100),
      });

      // Push + in-app notification only reach a registered resident account.
      const uid = tenant ? await residentsService.uidForTenant(tenant) : null;
      if (!uid) return;
      await pushService.sendToUser(uid, {
        title,
        body,
        url: `/resident/tenancy/${record.tenantId}`,
        tag: `rent-${record.id}`,
      });
      await userNotificationsService.createForUser(uid, 'resident', {
        type: 'rent_paid',
        title,
        body,
        url: `/resident/tenancy/${record.tenantId}`,
        ownerId: record.ownerId,
        metadata: { rentId: record.id, period: record.period },
      });
    } catch {
      /* best-effort — never block the payment flow */
    }
  }

  /**
   * Records a partial (or advance) payment toward a rent record by accumulating
   * `amountPaidPaise`. If the accumulated amount covers `amountDuePaise`, the
   * record is marked `paid` and a receipt number is assigned atomically (same
   * invariant as confirmRent). Otherwise it stays `pending` with progress shown.
   *
   * `amountPaise` is the increment being recorded now (must be > 0).
   */
  async recordPartialPayment(
    ownerId: string,
    recordId: string,
    confirmedBy: string,
    params: { amountPaise: number; paymentReference?: string }
  ): Promise<RentRecord> {
    if (!params.amountPaise || params.amountPaise <= 0) {
      throw new AppError(400, 'Payment amount must be greater than zero');
    }

    const recordRef = adminDb.collection('rent_records').doc(recordId);
    const ownerRef = adminDb.collection('owners').doc(ownerId);
    const now = Timestamp.now();
    let updatedRecord: RentRecord;

    await adminDb.runTransaction(async (transaction) => {
      const recordDoc = await transaction.get(recordRef);
      if (!recordDoc.exists) throw new AppError(404, 'Rent record not found');

      const recordData = recordDoc.data() as RentRecord;
      if (recordData.ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
      if (recordData.status === RENT_STATUS.PAID) {
        throw new AppError(400, 'This rent record is already fully paid');
      }
      if (recordData.status === RENT_STATUS.CANCELLED) {
        throw new AppError(400, 'This bill was cancelled (the resident had moved out), so no payment can be recorded on it.');
      }

      const due = recordData.amountDuePaise ?? 0;
      const alreadyPaid = recordData.amountPaidPaise ?? 0;
      const remaining = Math.max(0, due - alreadyPaid);
      if (remaining === 0) {
        throw new AppError(400, 'Nothing is left to pay on this bill. Use “Confirm payment” to mark it paid.');
      }
      // Reject overpayment rather than silently losing the excess.
      if (params.amountPaise > remaining) {
        throw new AppError(
          400,
          `Amount exceeds what's due. Only ₹${Math.round(remaining / 100)} remains on this rent.`
        );
      }
      const newPaid = Math.min(due, alreadyPaid + params.amountPaise);
      const fullyPaid = newPaid >= due;

      const updatePayload: Partial<RentRecord> = {
        amountPaidPaise: newPaid,
        updatedAt: now,
      };
      if (params.paymentReference) {
        updatePayload.paymentReference = params.paymentReference;
      }

      if (fullyPaid) {
        // Assign a per-property receipt number atomically, mirroring confirmRent
        // (a re-opened bill keeps the number already issued).
        const nextSeq =
          recordData.receiptNumber ??
          (await this.nextReceiptSeqInTxn(
            transaction,
            ownerId,
            recordData.propertyId || ownerId,
            ownerRef,
            now
          ));
        updatePayload.status = RENT_STATUS.PAID;
        updatePayload.paidBeforeSettlePaise = alreadyPaid;
        updatePayload.receiptNumber = nextSeq;
        updatePayload.confirmedAt = now;
        updatePayload.confirmedBy = confirmedBy;
      }

      transaction.update(recordRef, updatePayload);
      updatedRecord = { ...recordData, ...updatePayload };
    });

    await recordEvent({
      category: 'payment',
      message: `Partial payment ₹${Math.round(params.amountPaise / 100)} recorded for ${
        updatedRecord!.tenantName || 'tenant'
      } (${updatedRecord!.period})${updatedRecord!.status === RENT_STATUS.PAID ? ' · now fully paid' : ''}`,
      ownerId,
      actorUid: confirmedBy,
      targetId: recordId,
      amountPaise: params.amountPaise,
    });

    // Only notify when this partial payment tipped the record into fully paid.
    if (updatedRecord!.status === RENT_STATUS.PAID) {
      await this.notifyResidentPaid(updatedRecord!);
    }

    return updatedRecord!;
  }

  /**
   * Confirms multiple rent records in one request. Each record is confirmed in
   * its own transaction (sequentially, to keep the per-owner nextReceiptSeq
   * monotonic); failures are collected rather than aborting the whole batch.
   * Capped to protect against oversized requests.
   */
  async bulkConfirm(
    ownerId: string,
    recordIds: string[],
    confirmedBy: string
  ): Promise<{ confirmed: string[]; failed: Array<{ id: string; reason: string }> }> {
    const unique = Array.from(new Set(recordIds)).slice(0, 100);
    const confirmed: string[] = [];
    const failed: Array<{ id: string; reason: string }> = [];
    const toNotify: RentRecord[] = [];

    // Confirmations stay SEQUENTIAL (the per-owner receipt sequence must be
    // monotonic). Notifications are deferred (skipNotify) and fanned out in
    // parallel afterwards so a large batch doesn't serialize on email sends.
    for (const id of unique) {
      try {
        const rec = await this.confirmRent(ownerId, id, confirmedBy, {
          fallbackReference: 'Bulk confirmation',
          skipNotify: true,
        });
        confirmed.push(id);
        toNotify.push(rec);
      } catch (err: unknown) {
        failed.push({ id, reason: errorMessage(err, 'Failed') });
      }
    }

    // Best-effort, parallel (each notify is independently swallowed).
    await Promise.allSettled(toNotify.map((rec) => this.notifyResidentPaid(rec)));

    return { confirmed, failed };
  }

  /**
   * Rejects an unverified claim: moves back from 'verify' to 'pending' and releases UTR lock.
   */
  async rejectClaim(ownerId: string, recordId: string, reason: string): Promise<void> {
    const recordRef = adminDb.collection('rent_records').doc(recordId);

    await adminDb.runTransaction(async (transaction) => {
      const recordDoc = await transaction.get(recordRef);
      if (!recordDoc.exists) throw new AppError(404, 'Rent record not found');

      const data = recordDoc.data() as RentRecord;
      if (data.ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
      if (data.status !== RENT_STATUS.VERIFY) {
        throw new AppError(400, 'Can only reject records that are in verify status');
      }

      // Release the UTR lock if a reference was present. MUST use the same
      // hashed key the claim route wrote (`hashUtr`) — a plaintext key here
      // never matched, so rejected claims used to leave the UTR locked forever
      // and the resident could never re-submit that reference.
      // Soft release (8 Dec 2026): the ledger entry is KEPT with `releasedAt` +
      // reason, so who submitted which UTR stays on record; claimPayment treats
      // a released entry as free to claim again.
      if (data.paymentReference) {
        const utrDoc = adminDb.collection('utr_claims').doc(hashUtr(ownerId, data.paymentReference));
        transaction.set(utrDoc, { releasedAt: Timestamp.now(), releasedReason: reason || 'rejected' }, { merge: true });
      }

      transaction.update(recordRef, {
        status: RENT_STATUS.PENDING,
        paymentReference: null,
        proofPhotoId: null,
        rejectionReason: reason.trim(),
        updatedAt: Timestamp.now(),
      });
    });
  }

  /**
   * Resident-submitted payment claim: atomically dedup the UTR (so the same UPI
   * reference can't be claimed twice) and transition the resident's own rent
   * record from pending → verify. The caller MUST have already verified the
   * portal session + PIN and pass the resolved ownerId/tenantId. Owns the
   * Firestore transaction so the API route stays thin.
   */
  async claimPayment(params: {
    rentRecordId: string;
    ownerId: string;
    tenantId: string;
    normalizedUtr: string;
    proofPhotoId?: string;
  }): Promise<void> {
    const { rentRecordId, ownerId, tenantId, normalizedUtr, proofPhotoId } = params;
    const utrClaimRef = adminDb.collection('utr_claims').doc(hashUtr(ownerId, normalizedUtr));
    const rentRecordRef = adminDb.collection('rent_records').doc(rentRecordId);

    await adminDb.runTransaction(async (transaction) => {
      const existingUtr = await transaction.get(utrClaimRef);
      const prior = existingUtr.exists ? existingUtr.data()! : null;
      if (prior && !prior.releasedAt) {
        throw new AppError(
          409,
          'This UPI UTR number has already been claimed for another payment. Please verify the 12-digit number.'
        );
      }

      const rentRecordDoc = await transaction.get(rentRecordRef);
      if (!rentRecordDoc.exists) throw new AppError(404, 'Rent record not found');

      const rentData = rentRecordDoc.data()!;
      // Defense-in-depth: the record must belong to BOTH the resolved owner and
      // tenant of the verified portal session — mirrors confirmRent/reverseRent/
      // recordPartialPayment so the data layer enforces its own ownership boundary.
      if (rentData.ownerId !== ownerId || rentData.tenantId !== tenantId) {
        throw new AppError(403, 'Unauthorized rent record access');
      }
      if (rentData.status === RENT_STATUS.PAID) {
        throw new AppError(400, 'This rent record has already been marked as paid');
      }
      if (rentData.status === RENT_STATUS.CANCELLED) {
        throw new AppError(400, 'This bill has been cancelled — nothing is due on it.');
      }

      // A released (rejected) earlier claim of this UTR is kept in `history`.
      transaction.set(utrClaimRef, {
        ownerId,
        rentRecordId,
        tenantId,
        claimedAt: Timestamp.now(),
        ...(prior
          ? {
              history: [
                ...((prior.history as unknown[] | undefined) ?? []),
                {
                  rentRecordId: prior.rentRecordId ?? null,
                  tenantId: prior.tenantId ?? null,
                  claimedAt: prior.claimedAt ?? null,
                  releasedAt: prior.releasedAt ?? null,
                  releasedReason: prior.releasedReason ?? null,
                },
              ].slice(-20),
            }
          : {}),
      });
      transaction.update(rentRecordRef, {
        status: RENT_STATUS.VERIFY,
        paymentReference: normalizedUtr,
        proofPhotoId: proofPhotoId || null,
        claimedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });
  }

  /**
   * Stamps the reminder timestamp AND attempts to auto-send the reminder via
   * SMS (to the tenant's phone) and email (to a linked resident account), if
   * those providers are configured. When neither is configured it's a no-op and
   * the client keeps the free "open WhatsApp" flow. Returns which channels fired
   * so the UI can tell the owner what happened.
   */
  async recordReminded(
    ownerId: string,
    recordId: string
  ): Promise<{ sms: boolean; email: boolean }> {
    const record = await this.getRentRecord(recordId, ownerId);

    await adminDb.collection('rent_records').doc(recordId).update({
      lastRemindedAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });

    const channels = { sms: false, email: false };
    const due = ((record.amountDuePaise ?? 0) - (record.amountPaidPaise ?? 0)) / 100;
    const msg = `Rent reminder: ₹${Math.max(0, Math.round(due))} is pending for ${
      record.period || 'this month'
    }. Please pay via your PGPass portal. Thank you.`;

    // Tenant phone (for SMS).
    try {
      if (record.tenantId) {
        const tenantSnap = await adminDb.collection('tenants').doc(record.tenantId).get();
        const phone = tenantSnap.data()?.phone;
        if (phone) channels.sms = await smsService.send(phone, msg);

        // The email the owner entered on the stay, else the email of the
        // resident account LINKED to that stay (never looked up by phone).
        {
          const email =
            (tenantSnap.data()?.email as string | undefined)?.trim().toLowerCase() ||
            (await residentsService
              .emailForTenant({ residentUid: tenantSnap.data()?.residentUid as string | undefined })
              .catch(() => null));
          if (email) {
            channels.email = await emailService.send({
              to: email,
              subject: 'Rent reminder',
              html: `<p>${msg}</p>`,
            });
          }
        }
      }
    } catch {
      /* best-effort; stamping already succeeded */
    }

    // Record the reminder + which auto-channels fired (visible to admin).
    await recordEvent({
      category: 'comms',
      message: `Rent reminder sent (${record.tenantName || 'tenant'}, ${record.period}) · sms:${channels.sms} email:${channels.email}`,
      ownerId,
      targetId: recordId,
    });

    return channels;
  }

  /**
   * Owner-only audited reversal of an accidental 'paid' record.
   */
  async reverseRent(ownerId: string, recordId: string, reversalReason: string, actorUid: string): Promise<void> {
    if (!reversalReason || reversalReason.trim().length < 5) {
      throw new AppError(400, 'A valid explanation is required to reverse a paid record');
    }

    const recordRef = adminDb.collection('rent_records').doc(recordId);
    const now = Timestamp.now();

    await adminDb.runTransaction(async (transaction) => {
      const recordDoc = await transaction.get(recordRef);
      if (!recordDoc.exists) throw new AppError(404, 'Rent record not found');

      const data = recordDoc.data() as RentRecord;
      if (data.ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
      if (data.status !== RENT_STATUS.PAID) {
        throw new AppError(400, 'Only paid records can be reversed');
      }

      // Revert to pending, undoing ONLY the settling payment: part-payments
      // recorded before it stay (legacy records without the field revert to 0).
      const restoredPaid = Math.max(0, Math.min(data.paidBeforeSettlePaise ?? 0, data.amountDuePaise ?? 0));
      transaction.update(recordRef, {
        status: RENT_STATUS.PENDING,
        amountPaidPaise: restoredPaid,
        reversedAt: now,
        reversalReason: reversalReason.trim(),
        updatedAt: now,
      });

      // Write immutable audit_logs
      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(auditRef, {
        actorUid,
        actorRole: 'owner',
        action: 'reverse_rent_paid',
        targetType: 'rent_record',
        targetId: recordId,
        reason: reversalReason.trim(),
        previousReceiptNumber: data.receiptNumber || null,
        previousAmountPaidPaise: data.amountPaidPaise ?? null,
        restoredAmountPaidPaise: restoredPaid,
        createdAt: now,
      });
    });

    await recordEvent({
      category: 'payment',
      level: 'warn',
      message: `Rent payment REVERSED for record ${recordId} · reason: ${reversalReason.trim()}`,
      ownerId,
      actorUid,
      targetId: recordId,
    });
  }

  /**
   * The HTML body for a rent-reminder email. Single source of truth so the
   * bulk "email all unpaid" route and the per-resident reminder send the same
   * message. Pure — no I/O.
   */
  buildReminderEmailHtml(params: {
    tenantName: string;
    pgName: string;
    period: string;
    outstandingPaise: number;
    upiId?: string;
  }): string {
    const amountStr = formatCurrency(Math.max(0, params.outstandingPaise) / 100);
    return brandedEmail({
      heading: 'Rent reminder',
      pgName: params.pgName,
      bodyHtml: `<p style="margin:0 0 10px">Namaste ${escapeHtml(params.tenantName)},</p>
        <p style="margin:0 0 10px">This is a friendly reminder that your rent for <strong>${escapeHtml(
          params.period
        )}</strong> at <strong>${escapeHtml(params.pgName)}</strong> is pending.</p>
        <p style="margin:0 0 10px"><strong>Amount due: ${amountStr}</strong></p>
        ${
          params.upiId
            ? `<p style="margin:0">You can pay directly via UPI: <strong>${escapeHtml(
                params.upiId
              )}</strong></p>`
            : ''
        }`,
    });
  }

  /**
   * Email ONE resident their rent reminder from the owner's connected Gmail, and
   * stamp `lastRemindedAt` on success. Resolves the resident email from the
   * tenant's phone. Returns a structured outcome so the API can tell the owner
   * exactly what happened (no-email → WhatsApp instead; sent; failed). Assumes
   * the caller already verified owner Gmail is connected + the record is unpaid.
   */
  async sendEmailReminderForRecord(params: {
    ownerId: string;
    record: RentRecord;
    pgName: string;
    upiId?: string;
    /** Skip if this record was already reminded within the last N ms. Defaults
     * to {@link REMINDER_COOLDOWN_MS}; pass `0` to force a resend. */
    cooldownMs?: number;
  }): Promise<{ outcome: 'sent' | 'no_email' | 'failed' | 'throttled'; email?: string; tenantName: string }> {
    const { ownerId, record, pgName, upiId } = params;
    let tenantName = record.tenantName || 'Resident';

    // Idempotency guard: a double-click, browser retry, or the bulk endpoint
    // re-run must not email the same resident twice in quick succession. We gate
    // on the `lastRemindedAt` stamp written on the previous successful send.
    if (!canSendReminder(record.lastRemindedAt, Date.now(), params.cooldownMs)) {
      return { outcome: 'throttled', tenantName };
    }
    // Never remind about a settled or cancelled bill (e.g. a moved-out resident).
    if (record.status === RENT_STATUS.PAID || record.status === RENT_STATUS.CANCELLED) {
      return { outcome: 'no_email', tenantName };
    }

    let residentUid: string | undefined;
    let stayEmail: string | undefined;
    if (record.tenantId) {
      const tSnap = await adminDb.collection('tenants').doc(record.tenantId).get().catch(() => null);
      residentUid = (tSnap?.data()?.residentUid as string | undefined) || undefined;
      stayEmail = (tSnap?.data()?.email as string | undefined)?.trim().toLowerCase() || undefined;
      tenantName = (tSnap?.data()?.name as string) || tenantName;
    }

    // The email the owner entered on the stay first (reaches residents without
    // the app), else the LINKED resident account's. A lookup failure skips this
    // one resident instead of failing the whole bulk send.
    const email =
      stayEmail ||
      (residentUid ? await residentsService.emailForTenant({ residentUid }).catch(() => null) : null);
    if (!email) return { outcome: 'no_email', tenantName };

    const outstandingPaise = Math.max(0, (record.amountDuePaise ?? 0) - (record.amountPaidPaise ?? 0));
    const period = record.period || getCurrentPeriod();
    const ok = await sendFromOwnerGmail(ownerId, {
      to: email,
      subject: `Rent reminder — ${pgName} (${period})`,
      html: this.buildReminderEmailHtml({ tenantName, pgName, period, outstandingPaise, upiId }),
      fromName: pgName,
    }).catch(() => false);

    if (ok && record.id) {
      await adminDb
        .collection('rent_records')
        .doc(record.id)
        .update({ lastRemindedAt: Timestamp.now() })
        .catch(() => {});
    }
    return { outcome: ok ? 'sent' : 'failed', email, tenantName };
  }
}

export const rentService = new RentService();
