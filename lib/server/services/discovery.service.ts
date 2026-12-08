import 'server-only';
import { buildSearchKeys, normalizeCityKey, searchFields, searchWords } from '@/lib/searchKeys';
import { acquireJob } from '../jobs/jobRun';
import { houseRulesService } from './houseRules.service';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { PropertyPhoto, Timestampish } from '@/types';
import { tsToDate, tsToMillis } from '@/lib/utils';

interface PgReviewDoc {
  id: string;
  reviewerName?: string;
  reviewerRole?: string;
  rating: number;
  text?: string;
  updatedAt?: Timestampish;
}
import { Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';

export interface PublicListing {
  propertyId: string;
  ownerId: string;
  pgName: string;
  city?: string;
  area?: string;
  pgCategory?: string;
  foodPlan?: string;
  monthlyRent?: number; // indicative base rent
  coverPhotoUrl?: string; // first gallery photo, for the search card
  ratingAvg?: number; // 0 when no reviews
  ratingCount?: number;
}

/** Average helper from a {count,sum} aggregate. */
function avgOf(agg: { count?: number; sum?: number } | undefined): {
  ratingAvg: number;
  ratingCount: number;
} {
  const count = agg?.count || 0;
  const sum = agg?.sum || 0;
  return { ratingAvg: count > 0 ? Math.round((sum / count) * 10) / 10 : 0, ratingCount: count };
}

/** Only public-safe fields — never owner PII, UPI, PAN, etc. */
function toListing(id: string, data: Record<string, unknown>): PublicListing {
  const d = data as {
    ownerId: string;
    pgName?: string;
    city?: string;
    area?: string;
    pgCategory?: string;
    foodPlan?: string;
    monthlyRent?: number;
    coverPhotoUrl?: string;
    reviewAgg?: { count?: number; sum?: number };
  };
  return {
    propertyId: id,
    ownerId: d.ownerId,
    pgName: d.pgName || 'PG',
    city: d.city,
    area: d.area,
    pgCategory: d.pgCategory,
    foodPlan: d.foodPlan,
    monthlyRent: d.monthlyRent,
    coverPhotoUrl: d.coverPhotoUrl || undefined, // denormalized on first photo upload
    ...avgOf(d.reviewAgg),
  };
}

/** Distinct case variants of a typed city for an `in` query (max 30 allowed). */
export function cityCaseVariants(city: string | undefined): string[] {
  const raw = (city || '').trim().replace(/\s+/g, ' ');
  if (!raw) return [];
  const lower = raw.toLowerCase();
  const title = lower.replace(/(^|[\s-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  return Array.from(new Set([raw, lower, title, raw.toUpperCase()]));
}

/**
 * May the public (search, PG page, join requests) see this property? Listed by
 * the owner, not hidden by an admin (`features.discovery`), and the owner not
 * suspended (`ownerSuspended`, mirrored onto every property of the owner by
 * adminAccountsService.setAccountStatus — scale audit S8, 8 Dec 2026).
 */
export function isPubliclyVisible(d: Record<string, unknown> | undefined): boolean {
  if (!d || !d.isListed) return false;
  if ((d.features as { discovery?: boolean } | undefined)?.discovery === false) return false;
  return d.ownerSuspended !== true;
}

export class DiscoveryService {
  /**
   * Public PG search over listed properties, paged (scale audit S7).
   * `city` → exact `cityKey`; `q` → `searchKeys array-contains` its longest word,
   * the other words checked on the page. `cursor` = last property id of the
   * previous page; `nextCursor` is null on the last page.
   * Until the one-time backfill (`backfillSearchKeys`) has given every older
   * listing its keys, the first page also merges the old city-spelling query.
   */
  async search(params: { city?: string; q?: string; limit?: number; cursor?: string }): Promise<{ listings: PublicListing[]; nextCursor: string | null }> {
    const lim = Math.min(params.limit || 30, 50);
    const words = searchWords(params.q).sort((a, b) => b.length - a.length);
    const cityKey = normalizeCityKey(params.city);

    let query: Query = adminDb.collection('properties').where('isListed', '==', true);
    if (cityKey) query = query.where('cityKey', '==', cityKey);
    if (words[0]) query = query.where('searchKeys', 'array-contains', words[0]);
    query = query.orderBy('__name__').limit(lim);
    if (params.cursor) query = query.startAfter(params.cursor);
    const snap = await query.get();
    const docs: QueryDocumentSnapshot[] = [...snap.docs];
    const nextCursor = snap.size === lim ? snap.docs[snap.docs.length - 1].id : null;

    // Transition: listings written before search keys existed.
    if (!params.cursor && !(await this.searchKeysBackfilled())) {
      let legacy: Query = adminDb.collection('properties').where('isListed', '==', true);
      const cityVariants = cityCaseVariants(params.city);
      if (cityVariants.length === 1) legacy = legacy.where('city', '==', cityVariants[0]);
      else if (cityVariants.length > 1) legacy = legacy.where('city', 'in', cityVariants);
      const seen = new Set(docs.map((d) => d.id));
      for (const d of (await legacy.limit(lim).get()).docs) if (!seen.has(d.id)) docs.push(d);
    }

    let listings = docs
      .filter((d) => isPubliclyVisible(d.data()))
      .map((d) => ({ listing: toListing(d.id, d.data()), keys: (d.data().searchKeys as string[] | undefined) ?? null }));
    if (words.length) {
      listings = listings.filter(({ listing, keys }) => {
        const hay = keys ?? buildSearchKeys(listing);
        return words.every((w) => hay.includes(w));
      });
    }
    const out = listings.map((l) => l.listing);

    // Cover photos come from the denormalized `coverPhotoUrl` on the property
    // doc (set on first photo upload) — no per-listing query. Only legacy
    // listings that predate denormalization fall back to a one-off lookup, and
    // that fallback is capped so a public search can't fan out unboundedly.
    const missing = out.filter((l: PublicListing) => !l.coverPhotoUrl).slice(0, 10);
    await Promise.all(
      missing.map(async (l: PublicListing) => {
        const photoSnap = await adminDb
          .collection('property_photos')
          .where('propertyId', '==', l.propertyId)
          .limit(5)
          .get();
        const live = photoSnap.docs.find((d) => d.data().removed !== true);
        if (live) l.coverPhotoUrl = live.data().publicUrl;
      })
    );
    return { listings: out, nextCursor };
  }

  /** True once every older property got its search keys (job_runs/searchkeys_v1). Cached 10 min. */
  private backfillDone = false;
  private backfillCheckedAt = 0;
  private async searchKeysBackfilled(): Promise<boolean> {
    if (this.backfillDone) return true;
    if (Date.now() - this.backfillCheckedAt < 600_000) return false;
    this.backfillCheckedAt = Date.now();
    const snap = await adminDb.collection('job_runs').doc('searchkeys_v1').get().catch(() => null);
    this.backfillDone = !!snap?.data()?.state?.done;
    return this.backfillDone;
  }

  /**
   * One-time, resumable: give every existing property its search keys (run by
   * the nightly metrics job until done; ~1 read + 1 write per property).
   */
  async backfillSearchKeys(hasTime: () => boolean): Promise<{ done: boolean; updated: number }> {
    const job = await acquireJob<{ cursor: string | null; done: boolean }>('searchkeys_v1', { cursor: null, done: false });
    if (!job) return { done: false, updated: 0 };
    const st = job.state;
    let updated = 0;
    while (!st.done && hasTime()) {
      let q = adminDb.collection('properties').orderBy('__name__').limit(200);
      if (st.cursor) q = q.startAfter(st.cursor);
      const page = await q.get();
      const batch = adminDb.batch();
      let n = 0;
      for (const d of page.docs) {
        const data = d.data();
        if (data.searchVersion === 1) continue;
        batch.set(d.ref, searchFields(data), { merge: true });
        n++;
      }
      if (n) await batch.commit();
      updated += n;
      if (page.docs.length) st.cursor = page.docs[page.docs.length - 1].id;
      if (page.size < 200) st.done = true;
      await job.save(st);
    }
    await job.release(st);
    return { done: st.done, updated };
  }

  async getListing(propertyId: string): Promise<PublicListing> {
    const doc = await adminDb.collection('properties').doc(propertyId).get();
    // Same visibility as the public detail page: listed, not hidden by an admin,
    // owner not suspended (this also blocks join requests to a suspended PG).
    if (!doc.exists || !isPubliclyVisible(doc.data())) {
      throw new AppError(404, 'PG not found or not listed');
    }
    return toListing(doc.id, doc.data()!);
  }

  /**
   * Full public PG page: listing + gallery photos + visible reviews + a public
   * contact (phone + address). Still never exposes UPI, email, or internal data.
   */
  async getListingDetail(propertyId: string) {
    const propDoc = await adminDb.collection('properties').doc(propertyId).get();
    if (!propDoc.exists || !isPubliclyVisible(propDoc.data())) {
      throw new AppError(404, 'PG not found or not listed');
    }
    const data = propDoc.data()!;
    const listing = toListing(propDoc.id, data);

    const [photoSnap, reviewSnap, ownerDoc, houseRules] = await Promise.all([
      adminDb.collection('property_photos').where('propertyId', '==', propertyId).limit(60).get(),
      adminDb
        .collection('pg_reviews')
        .where('propertyId', '==', propertyId)
        .where('hidden', '==', false)
        .limit(50)
        .get(),
      adminDb.collection('owners').doc(listing.ownerId).get(),
      // House rules shown (and accepted) before asking to join.
      houseRulesService.publicFor(propertyId, listing.ownerId),
    ]);

    const photos = photoSnap.docs
      .filter((d) => d.data().removed !== true) // owner removed it (soft delete)
      .map((d) => d.data() as PropertyPhoto)
      .sort((a, b) => tsToMillis(b.createdAt) - tsToMillis(a.createdAt))
      .map((p) => ({
        id: p.id,
        category: p.category,
        caption: p.caption || null,
        sharingType: p.sharingType || null,
        publicUrl: p.publicUrl,
      }));

    // Hide reviews entirely if the admin disabled the reviews feature for this
    // PG (the property doc mirrors `features`; no extra read needed).
    const reviewsEnabled = data.features?.reviews !== false;
    const reviews = !reviewsEnabled
      ? []
      : reviewSnap.docs
          .map((d) => d.data() as PgReviewDoc)
          .sort((a, b) => tsToMillis(b.updatedAt) - tsToMillis(a.updatedAt))
          .map((r) => ({
            id: r.id,
            reviewerName: r.reviewerName,
            reviewerRole: r.reviewerRole,
            rating: r.rating,
            text: r.text || '',
            createdAt: tsToDate(r.updatedAt)?.toISOString() || null,
          }));

    // Public contact — phone + address only (owner opted into listing).
    const owner = ownerDoc.data() || {};
    const contact = {
      phone: owner.phone || null,
      address: data.pgAddress || owner.pgAddress || owner.address || null,
      amenities: data.pgAmenities || owner.pgAmenities || [],
      foodCuisine: data.foodCuisine || owner.foodCuisine || null,
    };

    return { listing, photos, reviews, contact, houseRules };
  }

  // Join requests live in joinRequests.service.ts (full accept → chat →
  // confirm-room lifecycle).
}

export const discoveryService = new DiscoveryService();
