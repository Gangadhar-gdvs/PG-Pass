import 'server-only';
import { adminAuth, adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { Resident, Tenant } from '@/types';
import { Timestamp } from 'firebase-admin/firestore';
import { normalizePhone } from '@/lib/utils';
import { verifyPortalSession } from '../security/portalAuth';
import { TenantsService } from './tenants.service';

// Canonical 10-digit phone key (shared helper — see lib/utils normalizePhone).
const cleanPhone = normalizePhone;

export class ResidentsService {
  /**
   * Promote an authenticated Firebase user into a resident account: sets the
   * `role: 'resident'` custom claim and stores the residents/{uid} profile.
   * The phone typed here is CONTACT INFO ONLY — it never links or unlocks a
   * stay. Stays are linked one at a time: by the resident's own join request
   * (owner confirms a room) or by proving that stay's pass (`linkWithPass`).
   */
  async register(uid: string, input: { name: string; phone: string; email?: string }): Promise<Resident> {
    const phone = cleanPhone(input.phone);
    if (phone.length !== 10) throw new AppError(400, 'A valid 10-digit phone number is required');
    if (!input.name || input.name.trim().length < 2) throw new AppError(400, 'Name is required');

    // Don't let an existing owner/staff/admin convert into a resident. Owners
    // normally carry NO role claim, so claims alone can't tell — check the
    // records too. An owner doc that is only a login stub (no PG set up) is not
    // an owner yet (someone who first tapped the owner login by mistake).
    const [user, ownerDoc, staffDoc, adminDoc] = await Promise.all([
      adminAuth.getUser(uid).catch(() => null),
      adminDb.collection('owners').doc(uid).get(),
      adminDb.collection('staff').doc(uid).get(),
      adminDb.collection('admin_users').doc(uid).get(),
    ]);
    const existingRole = (user?.customClaims as { role?: string } | undefined)?.role;
    const o = ownerDoc.data();
    const onboardedOwner = ownerDoc.exists && !!(o?.pgName || o?.plan || o?.accountStatus);
    if (
      user?.customClaims?.admin ||
      existingRole === 'owner' ||
      existingRole === 'staff' ||
      onboardedOwner ||
      (staffDoc.exists && !staffDoc.data()?.deletedAt) ||
      adminDoc.exists
    ) {
      throw new AppError(
        403,
        'This account is already used for a PG owner or staff login. Please use a different account for the resident app.'
      );
    }

    const ref = adminDb.collection('residents').doc(uid);
    const existing = await ref.get();
    const prev = existing.data() as Resident | undefined;

    await adminAuth.setCustomUserClaims(uid, { role: 'resident' });

    const now = Timestamp.now();
    const resident: Resident = {
      id: uid,
      name: input.name.trim(),
      phone,
      email: input.email?.trim().toLowerCase() || undefined,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    await ref.set(resident, { merge: true });
    return resident;
  }

  async getResident(uid: string): Promise<Resident | null> {
    const doc = await adminDb.collection('residents').doc(uid).get();
    return doc.exists ? ({ ...doc.data(), id: doc.id } as Resident) : null;
  }

  /**
   * Link ONE stay to this resident account by proving that stay's pass (link
   * + 4-digit PIN, with the portal lockout). Linking is PER STAY
   * (`tenants.residentUid`): a pass proves possession of that stay only — never
   * of a phone number — so it can't be used to reach the same person's stays
   * at other PGs (anyone can create a stay under someone else's number).
   */
  async linkWithPass(uid: string, token: string, pin: string): Promise<{ tenantId: string }> {
    const resident = await this.getResident(uid);
    if (!resident) throw new AppError(404, 'Resident profile not found');

    let session;
    try {
      session = await verifyPortalSession(token, pin);
    } catch (e: unknown) {
      // A wrong PIN is a 401 from the portal helper — surface it as a 400 so
      // the app doesn't mistake it for an expired login session.
      if (e instanceof AppError && e.statusCode === 401) throw new AppError(400, e.message);
      throw e;
    }

    const tenantRef = adminDb.collection('tenants').doc(session.tenantId);
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(tenantRef);
      if (!snap.exists) throw new AppError(404, 'This stay no longer exists.');
      const linked = snap.data()?.residentUid as string | undefined;
      if (linked && linked !== uid) {
        throw new AppError(
          409,
          'This stay is already linked to another PGPass account. If that isn’t you, please contact your PG manager.'
        );
      }
      if (!linked) {
        // Only one current stay per account; a past (moved-out) stay links freely.
        const t = snap.data()!;
        if (!t.deletedAt && !t.moveOutDate) await TenantsService.assertNoOtherOpenStay(tx, uid, session.tenantId);
        tx.update(tenantRef, { residentUid: uid, residentLinkedAt: Timestamp.now() });
      }
    });
    return { tenantId: session.tenantId };
  }

  /**
   * All active tenancies linked to this resident, matched by phone across every
   * PG. One resident can live in (or have a history with) multiple PGs.
   */
  async myTenancies(uid: string): Promise<Tenant[]> {
    const resident = await this.getResident(uid);
    if (!resident) throw new AppError(404, 'Resident profile not found');

    // Only stays explicitly linked to THIS account (join request confirmed by
    // the owner, or the stay's own pass proved) — never matched by phone.
    const snap = await adminDb.collection('tenants').where('residentUid', '==', uid).limit(50).get();
    return snap.docs
      .map((d) => ({ ...d.data(), id: d.id } as Tenant))
      .sort((a, b) => (a.deletedAt ? 1 : 0) - (b.deletedAt ? 1 : 0));
  }

  /**
   * The resident's tenancies enriched with the PG name + UPI id (resolved from
   * the property doc, falling back to the legacy owner doc) and an `active` flag.
   * Owns the per-tenancy lookups so API routes stay thin (no direct Firestore).
   */
  async myTenanciesEnriched(uid: string): Promise<
    Array<{
      tenantId: string;
      ownerId: string;
      propertyId: string;
      pgName: string;
      area?: string;
      upiId: string;
      bedLabel?: string;
      roomNumber?: string;
      moveInDate?: string;
      active: boolean;
    }>
  > {
    const tenancies = await this.myTenancies(uid);
    return Promise.all(
      tenancies.map(async (t) => {
        let pgName = '';
        let upiId = '';
        let area = '';
        const propSnap = await adminDb
          .collection('properties')
          .doc(t.propertyId || t.ownerId)
          .get();
        if (propSnap.exists) {
          pgName = propSnap.data()?.pgName || '';
          area = (propSnap.data()?.area as string) || (propSnap.data()?.city as string) || '';
        }
        const ownerSnap = await adminDb.collection('owners').doc(t.ownerId).get();
        if (ownerSnap.exists) {
          pgName = pgName || ownerSnap.data()?.pgName || 'PG';
          upiId = ownerSnap.data()?.upiId || '';
          area = area || (ownerSnap.data()?.area as string) || (ownerSnap.data()?.city as string) || '';
        }
        return {
          tenantId: t.id,
          ownerId: t.ownerId,
          propertyId: t.propertyId || t.ownerId,
          pgName,
          area: area || undefined,
          upiId,
          bedLabel: t.bedLabel,
          roomNumber: t.roomNumber,
          moveInDate: t.moveInDate,
          active: !t.deletedAt && t.accountStatus !== 'suspended',
        };
      })
    );
  }

  /** Assert a tenant belongs to this resident (phone match) and return it. */
  async assertOwnTenant(uid: string, tenantId: string): Promise<Tenant> {
    const resident = await this.getResident(uid);
    if (!resident) throw new AppError(404, 'Resident profile not found');
    const doc = await adminDb.collection('tenants').doc(tenantId).get();
    if (!doc.exists) throw new AppError(404, 'Tenancy not found');
    const tenant = { ...doc.data(), id: doc.id } as Tenant;
    if (tenant.residentUid !== uid) {
      throw new AppError(403, 'Not your tenancy');
    }
    return tenant;
  }

  /**
   * DPDP data-access/portability: gather EVERYTHING this resident's account
   * holds — profile + every linked tenancy with its rent, deposits and
   * maintenance tickets. Returns owner-safe fields only (no portal tokens, no
   * other residents' data). Scoped strictly to the caller's own records.
   */
  async exportMyData(uid: string): Promise<Record<string, unknown>> {
    const resident = await this.getResident(uid);
    if (!resident) throw new AppError(404, 'Resident profile not found');
    const tenancies = await this.myTenancies(uid);

    const tenancyExports = await Promise.all(
      tenancies.map(async (t) => {
        const [rentSnap, depSnap, ticketSnap] = await Promise.all([
          adminDb.collection('rent_records').where('tenantId', '==', t.id).limit(100).get(),
          adminDb.collection('deposits').where('ownerId', '==', t.ownerId).where('tenantId', '==', t.id).limit(100).get(),
          adminDb.collection('maintenance_tickets').where('ownerId', '==', t.ownerId).where('tenantId', '==', t.id).limit(100).get(),
        ]);
        return {
          pg: t.ownerName || undefined,
          room: t.roomNumber,
          bed: t.bedLabel,
          moveInDate: t.moveInDate,
          moveOutDate: t.moveOutDate,
          rentRecords: rentSnap.docs.map((d) => {
            const r = d.data();
            return {
              period: r.period,
              amountDuePaise: r.amountDuePaise,
              amountPaidPaise: r.amountPaidPaise,
              status: r.status,
              receiptNumber: r.receiptNumber,
            };
          }),
          deposits: depSnap.docs.map((d) => {
            const x = d.data();
            return { type: x.type, amountPaise: x.amountPaise, reason: x.reason, refundStatus: x.refundStatus };
          }),
          maintenanceTickets: ticketSnap.docs.map((d) => {
            const x = d.data();
            return { category: x.category, description: x.description, status: x.status };
          }),
        };
      })
    );

    // Everything else this account created: join requests (+ their chat),
    // reviews, staff ratings and in-app notifications. Each query is a single
    // equality on the caller's own uid (no composite index needed).
    const iso = (v: unknown) =>
      v && typeof (v as Timestamp).toDate === 'function' ? (v as Timestamp).toDate().toISOString() : null;
    const [joinSnap, reviewSnap, ratingSnap, notifSnap] = await Promise.all([
      adminDb.collection('join_requests').where('residentId', '==', uid).limit(100).get(),
      adminDb.collection('pg_reviews').where('reviewerUid', '==', uid).limit(100).get(),
      adminDb.collection('staff_ratings').where('reviewerUid', '==', uid).limit(100).get(),
      adminDb.collection('notifications').where('recipientUid', '==', uid).limit(200).get(),
    ]);
    const joinRequests = await Promise.all(
      joinSnap.docs.map(async (d) => {
        const r = d.data();
        const msgs = await d.ref.collection('messages').limit(500).get();
        return {
          propertyId: r.propertyId,
          status: r.status === 'approved' ? 'completed' : r.status,
          nameGiven: r.residentName,
          phoneGiven: r.residentPhone,
          message: r.message || '',
          preferredSharing: r.preferredSharing || null,
          preferredMoveIn: r.preferredMoveIn || null,
          declineReason: r.declineReason || null,
          createdAt: iso(r.createdAt),
          messages: msgs.docs
            .map((m) => ({ from: m.data().from, text: m.data().text, at: iso(m.data().createdAt) }))
            .sort((a, b) => String(a.at).localeCompare(String(b.at))),
        };
      })
    );

    return {
      exportedAt: new Date().toISOString(),
      note: 'Your PGPass personal data (DPDP data-access request). Portal tokens and other residents’ data are never included.',
      profile: { name: resident.name, phone: resident.phone, email: resident.email },
      tenancies: tenancyExports,
      joinRequests,
      reviews: reviewSnap.docs.map((d) => {
        const x = d.data();
        return { propertyId: x.propertyId, rating: x.rating, text: x.text, hidden: !!x.hidden, updatedAt: iso(x.updatedAt) };
      }),
      staffRatings: ratingSnap.docs.map((d) => {
        const x = d.data();
        return { rating: x.rating, note: x.note || '', updatedAt: iso(x.updatedAt) };
      }),
      notifications: notifSnap.docs.map((d) => {
        const x = d.data();
        return { title: x.title, body: x.body, read: !!x.read, createdAt: iso(x.createdAt) };
      }),
    };
  }

  /**
   * The resident account a STAY notifies: only the account explicitly linked
   * to it (`residentUid`). Never resolved by phone — a phone number proves
   * nothing about who owns an account.
   */
  async uidForTenant(tenant: { residentUid?: string | null }): Promise<string | null> {
    return tenant.residentUid || null;
  }

  /** Email of the resident account linked to a stay (see `uidForTenant`). */
  async emailForTenant(tenant: { residentUid?: string | null }): Promise<string | null> {
    if (!tenant.residentUid) return null;
    const snap = await adminDb.collection('residents').doc(tenant.residentUid).get();
    const email = (snap.data()?.email as string | undefined)?.trim().toLowerCase();
    return email || null;
  }
}

export const residentsService = new ResidentsService();
