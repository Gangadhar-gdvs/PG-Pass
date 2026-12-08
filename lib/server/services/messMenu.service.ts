import 'server-only';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { Timestamp } from 'firebase-admin/firestore';
import { cleanMenu, emptyMenu, menuIsEmpty, type WeeklyMenu } from '@/lib/messMenu';

/**
 * Weekly mess menu per PG (`mess_menus/{propertyId}`; roadmap 8 Dec 2026).
 * One small doc per PG — 1 read per view, 1 write per save (Spark-friendly).
 * Served only through the API (rules deny client access).
 */
export class MessMenuService {
  private async assertProperty(ownerId: string, propertyId: string) {
    if (propertyId === ownerId) return;
    const p = await adminDb.collection('properties').doc(propertyId).get();
    if (!p.exists || p.data()?.ownerId !== ownerId) throw new AppError(403, 'Unauthorized property access');
  }

  async get(ownerId: string, propertyId: string): Promise<{ menu: WeeklyMenu; note: string; updatedAt: string | null }> {
    await this.assertProperty(ownerId, propertyId);
    const snap = await adminDb.collection('mess_menus').doc(propertyId).get();
    const d = snap.data();
    if (!d || d.ownerId !== ownerId) return { menu: emptyMenu(), note: '', updatedAt: null };
    return { menu: cleanMenu(d.days), note: (d.note as string) || '', updatedAt: (d.updatedAt as Timestamp | undefined)?.toDate().toISOString() ?? null };
  }

  async save(ownerId: string, propertyId: string, input: { days: unknown; note?: string }, actorUid: string) {
    await this.assertProperty(ownerId, propertyId);
    const menu = cleanMenu(input.days);
    const note = (input.note || '').trim().slice(0, 300);
    const ref = adminDb.collection('mess_menus').doc(propertyId);
    const now = Timestamp.now();
    const prev = (await ref.get()).data();
    // Overwrite in place; the previous version is kept on the doc (no history lost).
    await ref.set({
      ownerId,
      propertyId,
      days: menu,
      note,
      updatedAt: now,
      updatedBy: actorUid,
      ...(prev?.days ? { previous: { days: prev.days, note: prev.note ?? '', updatedAt: prev.updatedAt ?? null } } : {}),
    });
    return { menu, note, updatedAt: now.toDate().toISOString(), empty: menuIsEmpty(menu) };
  }

  /** For a resident's stay page: the menu of the PG they live in. */
  async getForStay(tenant: { ownerId: string; propertyId?: string }) {
    const propertyId = tenant.propertyId || tenant.ownerId;
    const snap = await adminDb.collection('mess_menus').doc(propertyId).get();
    const d = snap.data();
    if (!d || d.ownerId !== tenant.ownerId) return null;
    const menu = cleanMenu(d.days);
    return menuIsEmpty(menu) ? null : { menu, note: (d.note as string) || '' };
  }
}

export const messMenuService = new MessMenuService();
