import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withCronAuth } from '@/lib/server/api/withCronAuth';
import { adminDb } from '@/lib/server/firebase-admin';
import { RENT_STATUS, ACCOUNT_STATUS } from '@/lib/constants/status';
import { rentDueDate, todayIST, currentPeriodIST, shiftPeriodBy } from '@/lib/utils';
import { Timestamp, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { rentBillEligibility } from '@/lib/rentEligibility';

export const POST = withErrorHandler(
  withCronAuth(async (_req: NextRequest) => {
    const todayStr = todayIST(); // IST calendar day (metrics doc id; read by adminOverview)
    const now = Timestamp.now();

    // 1. Compute platform metrics
    const ownersSnap = await adminDb.collection('owners').where('accountStatus', '==', ACCOUNT_STATUS.ACTIVE).count().get();
    const tenantsSnap = await adminDb.collection('tenants').where('deletedAt', '==', null).count().get();
    // Moved-out residents keep their record (history) — not active residents.
    const movedOutSnap = await adminDb
      .collection('tenants')
      .where('deletedAt', '==', null)
      .where('moveOutDate', '>', '')
      .count()
      .get();
    const bedsSnap = await adminDb.collection('beds').count().get();

    const activeOwnersCount = ownersSnap.data().count;
    const activeResidentsCount = Math.max(0, tenantsSnap.data().count - movedOutSnap.data().count);
    const totalBedsCount = bedsSnap.data().count;

    // 2. Identify stale verify claims (> 3 days unconfirmed)
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const staleClaimsSnap = await adminDb
      .collection('rent_records')
      .where('status', '==', RENT_STATUS.VERIFY)
      .where('claimedAt', '<=', Timestamp.fromDate(threeDaysAgo))
      .limit(50)
      .get();

    const staleCount = staleClaimsSnap.size;

    // 3. Write metrics/{todayStr}
    await adminDb.collection('metrics').doc(todayStr).set({
      date: todayStr,
      activeOwnersCount,
      activeResidentsCount,
      totalBedsCount,
      staleClaimsCount: staleCount,
      updatedAt: now,
    });

    // 4. Auto-generate next-period pending rent records for ALL active tenants.
    //    Paginated (no silent 100-tenant cap) with per-owner due-day caching to
    //    avoid an owner read per tenant.
    // Period arithmetic in IST — the old `setMonth(+1)` on a UTC Date skipped
    // February when run on 31 Jan and used the UTC month on the 1st.
    const nextPeriod = shiftPeriodBy(currentPeriodIST(), 1); // YYYY-MM

    const ownerDueDayCache = new Map<string, number | undefined>();
    async function dueDayFor(ownerId: string): Promise<number | undefined> {
      if (ownerDueDayCache.has(ownerId)) return ownerDueDayCache.get(ownerId);
      const snap = await adminDb.collection('owners').doc(ownerId).get();
      const dueDay = snap.exists ? (snap.data()?.rentDueDay as number | undefined) : undefined;
      ownerDueDayCache.set(ownerId, dueDay);
      return dueDay;
    }

    let generatedCount = 0;
    let processedTenants = 0;
    let skippedNoRent = 0;
    let skippedNotResident = 0;
    const PAGE = 300;
    // Firestore QueryDocumentSnapshot cursor; typed loosely to avoid the global
    // FirebaseFirestore namespace.
    let lastTenant: QueryDocumentSnapshot | undefined = undefined;
    let batch = adminDb.batch();
    let batchOps = 0;

    for (;;) {
      let tq = adminDb
        .collection('tenants')
        .where('deletedAt', '==', null)
        .orderBy('__name__')
        .limit(PAGE);
      if (lastTenant) tq = tq.startAfter(lastTenant);
      const page = await tq.get();
      if (page.empty) break;

      // BATCH READS: fetch all this page's existing rent-records and referenced
      // beds in two getAll() calls instead of two reads PER tenant (the old N+1
      // that timed out at scale). Empty ref lists are guarded (getAll() throws on
      // zero args).
      const rentRefs = page.docs.map((t) => adminDb.collection('rent_records').doc(`${t.id}_${nextPeriod}`));
      const bedIds = Array.from(
        new Set(page.docs.map((t) => t.data().bedId).filter((b): b is string => !!b))
      );
      const bedRefs = bedIds.map((id) => adminDb.collection('beds').doc(id));

      const [existingRentSnaps, bedSnaps] = await Promise.all([
        rentRefs.length ? adminDb.getAll(...rentRefs) : Promise.resolve([]),
        bedRefs.length ? adminDb.getAll(...bedRefs) : Promise.resolve([]),
      ]);

      const existsById = new Map(existingRentSnaps.map((s) => [s.id, s.exists]));
      const bedRentById = new Map<string, number | undefined>(
        bedSnaps.map((s) => [s.id, s.exists ? (s.data()?.rentAmountPaise as number | undefined) : undefined])
      );
      const bedById = new Map<string, { status?: string; tenantId?: string | null } | undefined>(
        bedSnaps.map((s) => [s.id, s.exists ? (s.data() as { status?: string; tenantId?: string | null }) : undefined])
      );

      for (const tenantDoc of page.docs) {
        processedTenants++;
        const tenant = tenantDoc.data();
        const docId = `${tenantDoc.id}_${nextPeriod}`;
        if (existsById.get(docId)) continue; // already generated

        // Moved-out residents keep their doc (deletedAt stays null), so check
        // they still occupy the bed before billing the next month.
        const eligibility = rentBillEligibility({
          tenantId: tenantDoc.id,
          tenant: { moveOutDate: tenant.moveOutDate },
          bed: tenant.bedId ? bedById.get(tenant.bedId) : undefined,
          nextPeriod,
        });
        if (!eligibility.bill) {
          skippedNotResident++;
          continue;
        }

        // No invented default: the rent must come from the tenant's bed. If it
        // can't be determined, SKIP (and count it) rather than fabricating a
        // figure — a wrong amount would create a wrong bill.
        // The rent agreed with this resident first; residents created before it
        // was stored fall back to the bed's price.
        const agreed = typeof tenant.rentAmountPaise === 'number' && tenant.rentAmountPaise > 0 ? tenant.rentAmountPaise : undefined;
        const rentAmountPaise = agreed ?? (tenant.bedId ? bedRentById.get(tenant.bedId) : undefined);
        if (!rentAmountPaise || rentAmountPaise <= 0) {
          skippedNoRent++;
          continue;
        }

        const dueDay = await dueDayFor(tenant.ownerId);

        batch.set(adminDb.collection('rent_records').doc(docId), {
          id: docId,
          ownerId: tenant.ownerId,
          propertyId: tenant.propertyId || tenant.ownerId,
          tenantId: tenantDoc.id,
          tenantName: tenant.name,
          bedId: tenant.bedId || null,
          period: nextPeriod,
          roomNumber: tenant.roomNumber || 'Unknown',
          bedLabel: tenant.bedLabel || 'Bed',
          lineItems: [{ label: 'Base Rent', amountPaise: rentAmountPaise }],
          prorated: false,
          amountDuePaise: rentAmountPaise,
          amountPaidPaise: 0,
          status: RENT_STATUS.PENDING,
          dueDate: rentDueDate(nextPeriod, dueDay),
          createdAt: now,
          updatedAt: now,
        });
        generatedCount++;
        batchOps++;

        // Firestore batches cap at 500 writes; commit and start a new one.
        if (batchOps >= 450) {
          await batch.commit();
          batch = adminDb.batch();
          batchOps = 0;
        }
      }

      lastTenant = page.docs[page.docs.length - 1];
      if (page.size < PAGE) break;
    }

    if (batchOps > 0) {
      await batch.commit();
    }

    // 5. Paid plans: reminders before the end date, 7 days' grace, then Free.
    const plans = await subscriptionsService.runExpiryJob().catch(() => ({ reminded: 0, downgraded: 0, failed: true }));

    return NextResponse.json({
      success: true,
      plans,
      metricsDate: todayStr,
      processedTenants,
      generatedRentRecords: generatedCount,
      skippedNoRent, // tenants whose rent couldn't be determined (no bill made)
      skippedNotResident, // moved out / bed vacant or re-let (no bill made)
      staleClaimsFound: staleCount,
    });
  })
);
