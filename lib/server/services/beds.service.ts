import 'server-only';
import { adminDb } from '../firebase-admin';
import { Bed } from '@/types';
import { AppError } from '../api/withErrorHandler';
import { BED_STATUS } from '@/lib/constants/status';
import { MAX_LIST_LIMIT } from '@/lib/constants/limits';
import { Timestamp } from 'firebase-admin/firestore';
import { getCurrentPeriod, shiftPeriodBy } from '@/lib/utils';
import { rentForPeriod, withBaseRent } from '@/lib/rentPlan';

/** A new bed doc as written to Firestore: the tenant fields are explicitly
 *  `null` (so a merge-revive clears any stale occupancy) rather than absent. */
type NewBedDoc = Omit<Bed, 'tenantId' | 'tenantName' | 'tenantPhone'> & {
  tenantId: null;
  tenantName: null;
  tenantPhone: null;
};

export class BedsService {
  constructor() {
    this.createBedsBatch = this.createBedsBatch.bind(this);
  }

  async listBeds(ownerId: string, limitCount = 50, startAfterId?: string): Promise<Bed[]> {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);
    // Filter soft-deleted in the QUERY (not in memory) so the page returns a
    // full `safeLimit` of ACTIVE beds and pagination can't skip active rows.
    // Requires composite index beds(ownerId, deletedAt, roomNumber) + beds are
    // created with `deletedAt: null`.
    let q = adminDb
      .collection('beds')
      .where('ownerId', '==', ownerId)
      .where('deletedAt', '==', null)
      .orderBy('roomNumber', 'asc')
      .limit(safeLimit);

    if (startAfterId) {
      const cursorDoc = await adminDb.collection('beds').doc(startAfterId).get();
      if (cursorDoc.exists) {
        q = q.startAfter(cursorDoc);
      }
    }

    const snap = await q.get();
    return snap.docs.map((d) => ({ ...d.data(), id: d.id } as Bed));
  }

  async getBed(bedId: string, ownerId: string): Promise<Bed> {
    const doc = await adminDb.collection('beds').doc(bedId).get();
    if (!doc.exists) {
      throw new AppError(404, 'Bed not found');
    }
    const data = doc.data() as Bed;
    if (data.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized bed access');
    }
    if (data.deletedAt) {
      throw new AppError(404, 'Bed not found');
    }
    return { ...data, id: doc.id };
  }

  async createBed(
    ownerId: string,
    data: {
      roomNumber: string;
      bedLabel: string;
      rentAmountPaise: number;
      floor?: number;
      propertyId?: string; // defaults to ownerId (primary property)
      sharingType?: '1' | '2' | '3' | '4' | '5' | '6';
      acType?: 'ac' | 'non-ac';
      roomAmenities?: string[];
    }
  ): Promise<Bed> {
    // 1. Quota check — owner read + ACTIVE bed count in parallel. We fetch only
    // the `deletedAt` field and count non-deleted in memory so soft-deleted beds
    // don't consume the plan quota (count() can't exclude missing/null cleanly).
    const [ownerDoc, bedsSnap] = await Promise.all([
      adminDb.collection('owners').doc(ownerId).get(),
      adminDb.collection('beds').where('ownerId', '==', ownerId).select('deletedAt').get(),
    ]);
    if (!ownerDoc.exists) {
      throw new AppError(404, 'Owner profile not found. Please complete setup.');
    }
    const maxBeds = ownerDoc.data()?.maxBeds ?? 20;
    const activeBedCount = bedsSnap.docs.filter((d) => !d.data()?.deletedAt).length;

    if (activeBedCount >= maxBeds) {
      throw new AppError(
        403,
        `Plan bed limit reached (${maxBeds} beds). Please upgrade your plan in Billing.`
      );
    }

    // Bed id is scoped to the property so two properties of one owner can reuse
    // room/bed labels without colliding. For the primary property
    // (propertyId == ownerId) this matches the legacy scheme exactly.
    const propertyId = data.propertyId || ownerId;
    const bedId = `${propertyId}_${data.roomNumber}_${data.bedLabel}`.replace(/[\s/]/g, '-');
    const bedRef = adminDb.collection('beds').doc(bedId);

    const existing = await bedRef.get();
    if (existing.exists && !existing.data()?.deletedAt) {
      throw new AppError(409, `Bed ${data.roomNumber}-${data.bedLabel} already exists`);
    }
    // If a soft-deleted bed occupies this id, it is revived below (set overwrites
    // it with a fresh vacant bed and clears deletedAt).

    const newBed: NewBedDoc = {
      id: bedId,
      ownerId,
      propertyId,
      roomNumber: data.roomNumber.trim(),
      bedLabel: data.bedLabel.trim(),
      rentAmountPaise: data.rentAmountPaise,
      monthlyRent: Math.round(data.rentAmountPaise / 100),
      floor: data.floor ?? 1,
      sharingType: data.sharingType,
      acType: data.acType,
      roomAmenities: data.roomAmenities,
      status: BED_STATUS.VACANT,
      tenantId: null,
      tenantName: null,
      tenantPhone: null,
      deletedAt: null, // explicit so `where('deletedAt','==',null)` matches
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    await bedRef.set(newBed);
    return newBed as unknown as Bed;
  }

  async createBedsBatch(
    ownerId: string,
    bedsList: Array<{
      roomNumber: string;
      bedLabel: string;
      rentAmountPaise: number;
      floor?: number;
      sharingType?: '1' | '2' | '3' | '4' | '5' | '6';
      acType?: 'ac' | 'non-ac';
      roomAmenities?: string[];
    }>,
    propertyId?: string
  ): Promise<{ count: number; kept: number }> {
    const effPropertyId = propertyId || ownerId; // primary property == ownerId
    // If a non-primary property is targeted, verify it belongs to this owner —
    // never trust a client-supplied propertyId for ID generation/scoping.
    if (propertyId && propertyId !== ownerId) {
      const propDoc = await adminDb.collection('properties').doc(propertyId).get();
      if (!propDoc.exists || propDoc.data()?.ownerId !== ownerId) {
        throw new AppError(403, 'Invalid property for this account');
      }
    }
    const idFor = (d: { roomNumber: string; bedLabel: string }) =>
      `${effPropertyId}_${d.roomNumber}_${d.bedLabel}`.replace(/[\s/]/g, '-');
    // De-duplicate within the request (last definition of an id wins).
    const byId = new Map<string, (typeof bedsList)[number]>();
    for (const data of bedsList) byId.set(idFor(data), data);
    const ids = Array.from(byId.keys());
    if (ids.length === 0) return { count: 0, kept: 0 };

    const [ownerDoc, bedsSnap, targetSnaps] = await Promise.all([
      adminDb.collection('owners').doc(ownerId).get(),
      adminDb.collection('beds').where('ownerId', '==', ownerId).select('deletedAt').get(),
      adminDb.getAll(...ids.map((id) => adminDb.collection('beds').doc(id))),
    ]);
    if (!ownerDoc.exists) {
      throw new AppError(404, 'Owner profile not found. Please complete setup.');
    }
    const maxBeds = ownerDoc.data()?.maxBeds ?? 20;

    // Count only ACTIVE beds — soft-deleted ones don't consume quota.
    const currentCount = bedsSnap.docs.filter((d) => !d.data()?.deletedAt).length;

    // NEVER overwrite a live bed: re-running "Add Room / Bed" regenerates the
    // same room numbers (101, 102 …), and the old merge-upsert reset occupied
    // beds to vacant (detaching their resident). Live beds are kept untouched;
    // only genuinely new ids are created and soft-deleted ones revived.
    const toCreate: string[] = [];
    const toRevive: Array<{ id: string; updateTime: Timestamp }> = [];
    let kept = 0;
    for (const snap of targetSnaps) {
      if (!snap.exists) toCreate.push(snap.id);
      // Revive only a removed bed that is genuinely EMPTY — never one that
      // (wrongly) still holds a resident or guest.
      else if (
        snap.data()?.ownerId === ownerId &&
        snap.data()?.deletedAt &&
        snap.data()?.status === BED_STATUS.VACANT &&
        !snap.data()?.tenantId
      ) {
        toRevive.push({ id: snap.id, updateTime: snap.updateTime! });
      } else kept++;
    }
    const adding = toCreate.length + toRevive.length;

    // Hard-cap at the plan limit with NO first-setup grace: the free-tier bed
    // limit is always authoritative, even on the very first batch. (Previously a
    // large first batch bypassed the limit and permanently inflated maxBeds,
    // which is the reported "free 20-bed limit isn't enforced" bug.) A PG that
    // genuinely needs more than its plan allows must upgrade in Billing.
    if (currentCount + adding > maxBeds) {
      const remaining = Math.max(0, maxBeds - currentCount);
      throw new AppError(
        403,
        `Adding ${adding} beds exceeds your plan limit (${maxBeds} beds). ` +
          `You currently have ${currentCount} and can add ${remaining} more. Please upgrade your plan in Billing.`
      );
    }
    if (adding === 0) return { count: 0, kept };

    const batch = adminDb.batch();
    const now = Timestamp.now();
    const docFor = (bedId: string): NewBedDoc => {
      const data = byId.get(bedId)!;
      return {
        id: bedId,
        ownerId,
        propertyId: effPropertyId,
        roomNumber: data.roomNumber.trim(),
        bedLabel: data.bedLabel.trim(),
        rentAmountPaise: data.rentAmountPaise,
        monthlyRent: Math.round(data.rentAmountPaise / 100),
        floor: data.floor ?? 1,
        sharingType: data.sharingType,
        acType: data.acType,
        roomAmenities: data.roomAmenities,
        status: BED_STATUS.VACANT,
        tenantId: null,
        tenantName: null,
        tenantPhone: null,
        deletedAt: null, // explicit: matches the deletedAt==null query + clears the soft-delete on revive
        createdAt: now,
        updatedAt: now,
      };
    };

    // `create` fails (whole batch, atomically) if a concurrent request created
    // the id meanwhile; a revive is preconditioned on the doc being unchanged
    // since we read it — so a race can never clobber a live bed either.
    for (const id of toCreate) batch.create(adminDb.collection('beds').doc(id), docFor(id));
    for (const { id, updateTime } of toRevive) {
      batch.update(
        adminDb.collection('beds').doc(id),
        docFor(id) as unknown as Record<string, unknown>,
        { lastUpdateTime: updateTime }
      );
    }

    await batch.commit();
    return { count: adding, kept };
  }

  async updateBed(
    bedId: string,
    ownerId: string,
    data: Partial<Pick<Bed, 'roomNumber' | 'bedLabel' | 'rentAmountPaise' | 'status'>>
  ): Promise<Bed> {
    const before = await this.getBed(bedId, ownerId); // ownership + not-deleted (404/403)
    const ref = adminDb.collection('beds').doc(bedId);
    let merged!: Bed;
    // A new price for an OCCUPIED bed is that resident's rent from next month:
    // their unpaid bills from next month on follow it (same rule as a rent
    // revision; this month's bill stays as raised). Read before the transaction.
    const nextPeriod = shiftPeriodBy(getCurrentPeriod(), 1);
    const futureBillRefs =
      data.rentAmountPaise !== undefined && before.tenantId
        ? (
            await adminDb.collection('rent_records').where('ownerId', '==', ownerId).where('tenantId', '==', before.tenantId).limit(240).get()
          ).docs
            .filter((d) => (d.data().period || '') >= nextPeriod)
            .map((d) => d.ref)
        : [];

    // Read-check-write in ONE transaction: a concurrent "add resident" can't
    // slip in between the status check and this update.
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const bed = { ...(snap.data() as Bed), id: bedId };
      if (!snap.exists || bed.ownerId !== ownerId || bed.deletedAt) throw new AppError(404, 'Bed not found');

      // A bed holding a resident or a short-stay guest changes status only through
      // move-out / guest checkout — otherwise e.g. OCCUPIED → MAINTENANCE → VACANT
      // would keep the old tenantId and let the bed be allocated twice.
      // Renaming an occupied bed would desync the resident's room/bed snapshot
      // (room-scoped notices, receipts) — move them out or rename when empty.
      const renaming =
        (data.roomNumber !== undefined && data.roomNumber !== bed.roomNumber) ||
        (data.bedLabel !== undefined && data.bedLabel !== bed.bedLabel);
      if (renaming && (bed.tenantId || bed.status === BED_STATUS.OCCUPIED || bed.status === BED_STATUS.GUEST)) {
        throw new AppError(400, 'Rename a bed only while it is empty.');
      }
      if (data.status && data.status !== bed.status) {
        if (bed.status === BED_STATUS.OCCUPIED || bed.tenantId) {
          throw new AppError(400, 'This bed has a resident. Move the resident out first, then change the bed status.');
        }
        if (bed.status === BED_STATUS.GUEST) {
          throw new AppError(400, 'A guest is staying in this bed. Check the guest out first.');
        }
        if (data.status === BED_STATUS.OCCUPIED || data.status === BED_STATUS.GUEST) {
          throw new AppError(400, 'Add a resident or check in a guest to occupy this bed.');
        }
      }

      // Changing an OCCUPIED bed's rent is how an owner revises that resident's
      // rent: carry it onto the stay too (bills use the stay's agreed rent).
      const rentChanged = data.rentAmountPaise !== undefined && data.rentAmountPaise !== bed.rentAmountPaise;
      const occupantRef = rentChanged && bed.tenantId ? adminDb.collection('tenants').doc(bed.tenantId) : null;
      const occupant = occupantRef ? await tx.get(occupantRef) : null;
      const futureBills = occupantRef && futureBillRefs.length ? await tx.getAll(...futureBillRefs) : [];

      const updatePayload: Partial<Bed> = {
        ...data,
        // Keep the legacy rupee mirror in sync (summary + discovery still read it).
        ...(data.rentAmountPaise !== undefined ? { monthlyRent: Math.round(data.rentAmountPaise / 100) } : {}),
        updatedAt: Timestamp.now(),
      };
      tx.update(ref, updatePayload);
      const o = occupant?.data();
      if (occupantRef && o && o.ownerId === ownerId && !o.deletedAt && !o.moveOutDate) {
        tx.update(occupantRef, {
          rentAmountPaise: data.rentAmountPaise,
          monthlyRent: Math.round((data.rentAmountPaise ?? 0) / 100),
          // A direct price edit replaces any pending revision; logged in history.
          scheduledRent: null,
          rentHistory: [
            ...((o.rentHistory as unknown[] | undefined) ?? []),
            {
              kind: 'bed_price',
              fromPaise: rentForPeriod(o as never, getCurrentPeriod()) ?? bed.rentAmountPaise ?? null,
              toPaise: data.rentAmountPaise,
              effectivePeriod: nextPeriod,
              reason: null,
              by: ownerId,
              at: new Date().toISOString(),
            },
          ].slice(-100),
          updatedAt: Timestamp.now(),
        });
      }
      if (occupantRef && o && o.ownerId === ownerId && !o.deletedAt && !o.moveOutDate && data.rentAmountPaise) {
        for (const b of futureBills) {
          const bill = b.data();
          if (!b.exists || !bill || bill.tenantId !== bed.tenantId) continue;
          if (bill.status !== 'pending' || (bill.amountPaidPaise ?? 0) > 0) continue; // paid / part-paid = history
          tx.update(b.ref, { ...withBaseRent(bill, data.rentAmountPaise), updatedAt: Timestamp.now() });
        }
      }
      merged = { ...bed, ...updatePayload };
    });
    return merged;
  }

  async deleteBed(bedId: string, ownerId: string): Promise<void> {
    await this.getBed(bedId, ownerId); // ownership + not already deleted
    const ref = adminDb.collection('beds').doc(bedId);
    // Check + soft-delete in ONE transaction: a resident/guest assigned in
    // between must not end up on a removed bed.
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const bed = snap.data() as Bed | undefined;
      if (!snap.exists || !bed || bed.ownerId !== ownerId || bed.deletedAt) {
        throw new AppError(404, 'Bed not found');
      }
      if (bed.status === BED_STATUS.OCCUPIED || bed.status === BED_STATUS.GUEST || bed.tenantId) {
        throw new AppError(400, 'Cannot delete an occupied bed. Vacate the resident or check the guest out first.');
      }
      // SOFT delete — keep the bed record (occupancy history references it) but
      // mark it removed so it disappears from active inventory.
      tx.update(ref, { deletedAt: Timestamp.now(), updatedAt: Timestamp.now() });
    });
  }
}

/**
 * Beds carry a snapshot of the resident (name + phone). Staff without
 * residents/rent access (e.g. a maintenance-only warden) get the beds with that
 * snapshot blanked — the same boundary as the residents list itself.
 */
export function redactBedResidents<T extends { tenantName?: string | null; tenantPhone?: string | null }>(
  beds: T[],
  canSeeResidents: boolean
): T[] {
  if (canSeeResidents) return beds;
  return beds.map((b) => ({ ...b, tenantName: b.tenantName ? 'Occupied' : null, tenantPhone: null }));
}

export const bedsService = new BedsService();

export async function createBedsBatch(
  ownerId: string,
  bedsList: Array<{
    roomNumber: string;
    bedLabel: string;
    rentAmountPaise: number;
    floor?: number;
    sharingType?: '1' | '2' | '3' | '4' | '5' | '6';
    acType?: 'ac' | 'non-ac';
    roomAmenities?: string[];
  }>,
  propertyId?: string
): Promise<{ count: number; kept: number }> {
  return bedsService.createBedsBatch(ownerId, bedsList, propertyId);
}
