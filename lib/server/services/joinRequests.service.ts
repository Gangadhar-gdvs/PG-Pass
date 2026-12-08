import 'server-only';
import { houseRulesService } from './houseRules.service';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { JoinRequest, JoinRequestMessage, JoinRequestStatus } from '@/types';
import { tsToDate, tsToMillis } from '@/lib/utils';
import { recordEvent } from './systemLogs.service';
import { userNotificationsService } from './userNotifications.service';
import { discoveryService } from './discovery.service';
import { tenantsService, type CreateTenantInput } from './tenants.service';

/**
 * Join requests — the resident ⇄ PG conversation that ends in a confirmed room.
 *
 *   pending ──owner accepts──▶ accepted ──owner confirms a bed──▶ completed
 *      └─ owner declines / resident cancels ─▶ declined | cancelled
 *
 * Accepting does NOT allocate anything: it opens a message thread (and shares
 * contact details) so both sides can agree on the room, rent and move-in date
 * first. Only `confirmRoom` creates the stay — atomically with closing the
 * request (see tenantsService.createTenant `joinRequestId`) — and links it to
 * the requesting resident's ACCOUNT, so it appears in their app immediately.
 *
 * Every read/write is scoped: owners/staff to their own `ownerId`, residents
 * to their own `residentId`. All storage is server-only (firestore.rules deny).
 */

export type JoinActor =
  | { kind: 'owner'; ownerId: string; uid: string }
  | { kind: 'resident'; uid: string };

const OPEN: ReadonlyArray<JoinRequestStatus> = ['pending', 'accepted'];
const CLOSED_RAW = ['declined', 'cancelled', 'completed', 'approved'];
const MAX_OPEN_PER_RESIDENT = 5;
const MAX_MESSAGE_CHARS = 1000;

/**
 * Legacy `approved` (pre-chat flow): the owner had already added the resident
 * through the old Add-Tenant form, so it is CLOSED — treating it as open would
 * let the owner confirm a second stay for the same person.
 */
function statusOf(r: Pick<JoinRequest, 'status'>): JoinRequestStatus {
  return r.status === 'approved' ? 'completed' : r.status;
}

/** Name lookups after a commit must never turn a committed action into a 500. */
const safeName = (p: Promise<string>) => p.catch(() => 'The PG');

const iso = (v: unknown) => tsToDate(v as never)?.toISOString() ?? null;

function ownerDto(r: JoinRequest) {
  return {
    id: r.id,
    propertyId: r.propertyId,
    residentName: r.residentName,
    residentPhone: r.residentPhone,
    message: r.message || '',
    preferredSharing: r.preferredSharing || null,
    preferredMoveIn: r.preferredMoveIn || null,
    status: statusOf(r),
    declineReason: r.declineReason || null,
    tenantId: r.tenantId || null,
    roomNumber: r.roomNumber || null,
    bedLabel: r.bedLabel || null,
    unread: r.unreadOwner || 0,
    lastMessageAt: iso(r.lastMessageAt),
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt ?? r.createdAt),
  };
}

export class JoinRequestsService {
  private ref(id: string) {
    return adminDb.collection('join_requests').doc(id);
  }

  /** Load + authorize. Owners see their PG's requests; residents only their own. */
  private async loadFor(id: string, actor: JoinActor): Promise<JoinRequest> {
    if (!id || id.includes('/')) throw new AppError(404, 'Request not found');
    const snap = await this.ref(id).get();
    const r = snap.exists ? ({ ...snap.data(), id: snap.id } as JoinRequest) : null;
    const allowed =
      !!r && (actor.kind === 'owner' ? r.ownerId === actor.ownerId : r.residentId === actor.uid);
    // Same answer for "missing" and "not yours" — ids are never confirmed.
    if (!r || !allowed) throw new AppError(404, 'Request not found');
    return r;
  }

  // ---------------------------------------------------------------- resident

  async request(params: {
    propertyId: string;
    residentUid: string;
    message?: string;
    preferredSharing?: string;
    preferredMoveIn?: string;
    /** The house-rules version the resident read and accepted (required when the PG has rules). */
    acceptedRulesVersion?: number;
  }) {
    const residentSnap = await adminDb.collection('residents').doc(params.residentUid).get();
    if (!residentSnap.exists) throw new AppError(404, 'Resident profile not found');
    const resident = residentSnap.data()!;
    const listing = await discoveryService.getListing(params.propertyId); // listed PGs only

    // House rules: the resident must accept the PG's CURRENT rules to ask to join.
    const rules = await houseRulesService.publicFor(params.propertyId, listing.ownerId);
    if (rules && params.acceptedRulesVersion !== rules.version) {
      throw new AppError(
        400,
        params.acceptedRulesVersion ? 'The PG just updated its house rules — please read and accept them again.' : 'Please read and accept the PG’s house rules first.',
        'RULES_NOT_ACCEPTED'
      );
    }

    const now = Timestamp.now();
    // A NEW request id each time: a closed request (and its message thread)
    // stays as history — nothing is overwritten or deleted on re-request.
    const id = adminDb.collection('join_requests').doc().id; // random, collision-free
    const doc: JoinRequest = {
      id,
      propertyId: params.propertyId,
      ownerId: listing.ownerId,
      residentId: params.residentUid,
      residentName: (resident.name as string) || 'Resident',
      residentPhone: (resident.phone as string) || '',
      message: params.message?.trim().slice(0, 300) || undefined,
      preferredSharing: params.preferredSharing || undefined,
      preferredMoveIn: params.preferredMoveIn || undefined,
      status: 'pending',
      ...(rules ? { rulesAcceptedVersion: rules.version, rulesAcceptedAt: new Date().toISOString() } : {}),
      unreadOwner: 0,
      unreadResident: 0,
      createdAt: now,
      updatedAt: now,
    };
    // Open-request checks + create in ONE transaction (a double-tap can't open
    // two requests for the same PG). Anti-spam: a few open requests at a time.
    await adminDb.runTransaction(async (tx) => {
      // Query the OPEN ones directly (equality + `in`, no index needed) — a
      // lifetime-capped scan would miss open requests once history grows.
      const mine = await tx.get(
        adminDb
          .collection('join_requests')
          .where('residentId', '==', params.residentUid)
          .where('status', 'in', [...OPEN])
          .limit(50)
      );
      const open = mine.docs;
      if (open.some((d) => d.data().propertyId === params.propertyId)) {
        throw new AppError(409, 'You already have an open request for this PG. Check “My requests”.');
      }
      if (open.length >= MAX_OPEN_PER_RESIDENT) {
        throw new AppError(
          429,
          `You can have up to ${MAX_OPEN_PER_RESIDENT} open requests. Cancel one in “My requests” to send another.`
        );
      }
      tx.create(this.ref(id), doc);
    });

    await userNotificationsService.createForUser(listing.ownerId, 'owner', {
      type: 'join_request',
      title: 'New join request',
      body: `${doc.residentName} wants to join ${listing.pgName}.`,
      url: `/requests?id=${encodeURIComponent(id)}`,
      ownerId: listing.ownerId,
    });
    return { id, status: 'pending' as const };
  }

  /** The resident's own requests, with PG name + (once accepted) owner contact. */
  async listForResident(uid: string) {
    const snap = await adminDb.collection('join_requests').where('residentId', '==', uid).limit(100).get();
    const rows = snap.docs.map((d) => ({ ...d.data(), id: d.id } as JoinRequest));
    const propRefs = Array.from(new Set(rows.map((r) => r.propertyId))).map((id) =>
      adminDb.collection('properties').doc(id)
    );
    const ownerRefs = Array.from(new Set(rows.map((r) => r.ownerId))).map((id) =>
      adminDb.collection('owners').doc(id)
    );
    const [props, owners] = await Promise.all([
      propRefs.length ? adminDb.getAll(...propRefs) : Promise.resolve([]),
      ownerRefs.length ? adminDb.getAll(...ownerRefs) : Promise.resolve([]),
    ]);
    const pgName = new Map(props.map((p) => [p.id, (p.data()?.pgName as string) || '']));
    const area = new Map(props.map((p) => [p.id, (p.data()?.area as string) || (p.data()?.city as string) || '']));
    const owner = new Map(owners.map((o) => [o.id, o.data() || {}]));

    return rows
      .map((r) => {
        const st = statusOf(r);
        const o = owner.get(r.ownerId) as Record<string, unknown> | undefined;
        const connected = st === 'accepted' || st === 'completed';
        return {
          id: r.id,
          propertyId: r.propertyId,
          pgName: pgName.get(r.propertyId) || (o?.pgName as string) || 'PG',
          area: area.get(r.propertyId) || null,
          status: st,
          message: r.message || '',
          declineReason: r.declineReason || null,
          // Contact is shared only once the owner accepted the conversation.
          ownerName: connected ? ((o?.name as string) || null) : null,
          ownerPhone: connected ? ((o?.phone as string) || null) : null,
          tenantId: st === 'completed' ? r.tenantId || null : null,
          roomNumber: st === 'completed' ? r.roomNumber || null : null,
          bedLabel: st === 'completed' ? r.bedLabel || null : null,
          unread: r.unreadResident || 0,
          createdAt: iso(r.createdAt),
          updatedAt: iso(r.updatedAt ?? r.createdAt),
        };
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async cancel(uid: string, id: string): Promise<void> {
    let r!: JoinRequest;
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref(id));
      const cur = snap.data() as JoinRequest | undefined;
      if (!snap.exists || cur?.residentId !== uid) throw new AppError(404, 'Request not found');
      if (!OPEN.includes(statusOf(cur))) throw new AppError(409, 'This request is already closed.');
      const now = Timestamp.now();
      tx.update(this.ref(id), { status: 'cancelled', closedAt: now, updatedAt: now });
      r = { ...cur, id };
    });
    await userNotificationsService.createForUser(r.ownerId, 'owner', {
      type: 'join_request',
      title: 'Join request withdrawn',
      body: `${r.residentName} withdrew their request.`,
      url: `/requests?id=${encodeURIComponent(id)}`,
      ownerId: r.ownerId,
    });
  }

  // ------------------------------------------------------------------ owner

  async listForOwner(ownerId: string, filter: 'pending' | 'open' | 'closed' | 'all' = 'open') {
    // Filter by status IN THE QUERY, newest first (index: ownerId, status,
    // createdAt DESC) — an unfiltered capped scan hid new requests once a PG
    // had a long history.
    const statuses =
      filter === 'pending'
        ? ['pending']
        : filter === 'open'
          ? [...OPEN]
          : filter === 'closed'
            ? CLOSED_RAW
            : [...OPEN, ...CLOSED_RAW];
    const snap = await adminDb
      .collection('join_requests')
      .where('ownerId', '==', ownerId)
      .where('status', 'in', statuses)
      .orderBy('createdAt', 'desc')
      .limit(200)
      .get();
    return snap.docs
      .map((d) => ({ ...d.data(), id: d.id } as JoinRequest))
      .sort((a, b) => tsToMillis(b.updatedAt ?? b.createdAt) - tsToMillis(a.updatedAt ?? a.createdAt))
      .map(ownerDto);
  }

  /** Accept = start the conversation. No bed is allocated yet. */
  async accept(ownerId: string, id: string, actorUid: string) {
    const r = await this.transition(ownerId, id, ['pending'], (now) => ({
      status: 'accepted',
      acceptedAt: now,
      reviewedAt: now,
      reviewedBy: actorUid,
      updatedAt: now,
    }));
    const pg = await safeName(this.pgName(r.propertyId));
    await userNotificationsService.createForUser(r.residentId, 'resident', {
      type: 'join_request',
      title: `${pg} accepted your request`,
      body: 'Chat with the owner to agree on your room, rent and move-in date.',
      url: `/resident/requests?id=${encodeURIComponent(id)}`,
    });
    await recordEvent({
      category: 'discovery',
      message: `Join request accepted (${id})`,
      ownerId,
      actorUid,
      targetId: id,
    });
  }

  async decline(ownerId: string, id: string, actorUid: string, reason?: string) {
    const clean = reason?.trim().slice(0, 200) || undefined;
    const r = await this.transition(ownerId, id, ['pending', 'accepted'], (now) => ({
      status: 'declined',
      ...(clean ? { declineReason: clean } : {}),
      reviewedAt: now,
      reviewedBy: actorUid,
      closedAt: now,
      updatedAt: now,
    }));
    const pg = await safeName(this.pgName(r.propertyId));
    await userNotificationsService.createForUser(r.residentId, 'resident', {
      type: 'join_request',
      title: `${pg} can’t take your request`,
      body: clean || 'The owner declined this request. You can look for another PG.',
      url: `/resident/requests?id=${encodeURIComponent(id)}`,
    });
    await recordEvent({
      category: 'discovery',
      message: `Join request declined (${id})`,
      ownerId,
      actorUid,
      targetId: id,
    });
  }

  /**
   * Owner confirms the agreed room → creates the stay (bed check, quota, first
   * bill, pass link…) and completes the request in ONE transaction. The stay is
   * linked to the requester's account (`residentUid`).
   */
  async confirmRoom(ownerId: string, id: string, input: CreateTenantInput) {
    const r = await this.loadFor(id, { kind: 'owner', ownerId, uid: ownerId });
    if (statusOf(r) !== 'accepted') {
      throw new AppError(409, 'Accept the request and agree on the room with the resident first.');
    }
    const result = await tenantsService.createTenant(ownerId, input, { joinRequestId: id });

    await userNotificationsService.createForUser(r.residentId, 'resident', {
      type: 'join_request',
      title: 'Your room is confirmed 🎉',
      body: `Room ${result.tenant.roomNumber} · Bed ${result.tenant.bedLabel}, moving in ${result.tenant.moveInDate}.`,
      url: `/resident/tenancy/${result.tenant.id}`,
    });
    return result;
  }

  // --------------------------------------------------------------- messages

  async listMessages(id: string, actor: JoinActor) {
    const r = await this.loadFor(id, actor);
    const snap = await this.ref(id).collection('messages').orderBy('createdAt', 'asc').limitToLast(200).get();
    // Reading clears this side's unread counter (only when there is one).
    // Subtract only what was seen — a message arriving meanwhile stays unread.
    const unreadField = actor.kind === 'owner' ? 'unreadOwner' : 'unreadResident';
    const seen = r[unreadField] || 0;
    if (seen > 0) {
      await this.ref(id).update({ [unreadField]: FieldValue.increment(-seen) }).catch(() => {});
    }
    return {
      status: statusOf(r),
      canMessage: statusOf(r) === 'accepted',
      messages: snap.docs.map((d) => {
        const m = d.data() as JoinRequestMessage;
        return { id: d.id, from: m.from, text: m.text, createdAt: iso(m.createdAt), mine: m.from === actor.kind };
      }),
    };
  }

  async postMessage(id: string, actor: JoinActor, text: string) {
    const clean = (text || '').trim().slice(0, MAX_MESSAGE_CHARS);
    if (!clean) throw new AppError(400, 'Type a message first');
    const from = actor.kind;
    let r!: JoinRequest;
    let notify = false;

    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref(id));
      r = { ...(snap.data() as JoinRequest), id };
      const allowed =
        snap.exists && (actor.kind === 'owner' ? r.ownerId === actor.ownerId : r.residentId === actor.uid);
      if (!allowed) throw new AppError(404, 'Request not found');
      if (statusOf(r) !== 'accepted') {
        throw new AppError(
          409,
          statusOf(r) === 'pending'
            ? 'Messages open once the owner accepts the request.'
            : 'This request is closed.'
        );
      }
      const now = Timestamp.now();
      const msgRef = this.ref(id).collection('messages').doc();
      tx.set(msgRef, { id: msgRef.id, from, senderUid: actor.uid, text: clean, createdAt: now });
      // Notify only on the first message of a burst from this side.
      notify = r.lastMessageBy !== from;
      tx.update(this.ref(id), {
        lastMessageAt: now,
        lastMessageBy: from,
        updatedAt: now,
        [from === 'owner' ? 'unreadResident' : 'unreadOwner']: FieldValue.increment(1),
      });
    });

    if (notify) {
      if (from === 'owner') {
        await userNotificationsService.createForUser(r.residentId, 'resident', {
          type: 'join_request',
          title: `New message from ${await safeName(this.pgName(r.propertyId))}`,
          body: clean.slice(0, 140),
          url: `/resident/requests?id=${encodeURIComponent(id)}`,
        });
      } else {
        await userNotificationsService.createForUser(r.ownerId, 'owner', {
          type: 'join_request',
          title: `New message from ${r.residentName}`,
          body: clean.slice(0, 140),
          url: `/requests?id=${encodeURIComponent(id)}`,
          ownerId: r.ownerId,
        });
      }
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------- helpers

  private async transition(
    ownerId: string,
    id: string,
    from: JoinRequestStatus[],
    patch: (now: Timestamp) => Record<string, unknown>
  ): Promise<JoinRequest> {
    let out!: JoinRequest;
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(this.ref(id));
      const r = snap.data() as JoinRequest | undefined;
      if (!snap.exists || r?.ownerId !== ownerId) throw new AppError(404, 'Request not found');
      if (!from.includes(statusOf(r))) {
        throw new AppError(409, 'This request has already been handled. Refresh to see its latest status.');
      }
      tx.update(this.ref(id), patch(Timestamp.now()));
      out = { ...r, id };
    });
    return out;
  }

  private async pgName(propertyId: string): Promise<string> {
    const p = await adminDb.collection('properties').doc(propertyId).get();
    return (p.data()?.pgName as string) || 'The PG';
  }
}

export const joinRequestsService = new JoinRequestsService();
