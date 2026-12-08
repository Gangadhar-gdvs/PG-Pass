import 'server-only';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { Timestamp } from 'firebase-admin/firestore';
import { cleanRules, defaultRules, needsAcceptance, ruleLines, type HouseRules, type RulesAcceptance } from '@/lib/houseRules';
import type { Tenant } from '@/types';

/**
 * PG house rules & terms per property (`house_rules/{propertyId}`; 8 Dec 2026).
 * One small doc per PG: 1 read per view, 1 write per save (Spark-friendly).
 * Served only via the API (rules deny client access). Every save bumps
 * `version`; the previous version is kept on the doc (nothing is lost).
 * A stay's acceptance lives on the tenant doc (`rulesAcceptance` + history).
 */
export class HouseRulesService {
  private async assertProperty(ownerId: string, propertyId: string) {
    if (propertyId === ownerId) return;
    const p = await adminDb.collection('properties').doc(propertyId).get();
    if (!p.exists || p.data()?.ownerId !== ownerId) throw new AppError(403, 'Unauthorized property access');
  }

  private async noticeDays(ownerId: string): Promise<number | undefined> {
    const o = await adminDb.collection('owners').doc(ownerId).get();
    const n = o.data()?.noticePeriodDays;
    return typeof n === 'number' && n > 0 ? n : undefined;
  }

  private fromDoc(d: FirebaseFirestore.DocumentData | undefined): HouseRules {
    if (!d) return defaultRules();
    const clean = cleanRules(d);
    return { ...clean, version: (d.version as number) || 0, updatedAt: (d.updatedAt as Timestamp | undefined)?.toDate().toISOString() ?? null };
  }

  /** Owner / staff view (defaults when never saved). */
  async get(ownerId: string, propertyId: string): Promise<HouseRules & { lines: string[] }> {
    await this.assertProperty(ownerId, propertyId);
    const snap = await adminDb.collection('house_rules').doc(propertyId).get();
    const rules = snap.exists && snap.data()?.ownerId === ownerId ? this.fromDoc(snap.data()) : defaultRules();
    return { ...rules, lines: ruleLines(rules, { noticePeriodDays: await this.noticeDays(ownerId) }) };
  }

  async save(ownerId: string, propertyId: string, input: { selected?: unknown; custom?: unknown; timings?: unknown }, actorUid: string) {
    await this.assertProperty(ownerId, propertyId);
    const clean = cleanRules(input);
    const lines = ruleLines(clean, { noticePeriodDays: await this.noticeDays(ownerId) });
    if (lines.length === 0) throw new AppError(400, 'Add at least one rule or timing.');
    const ref = adminDb.collection('house_rules').doc(propertyId);
    const now = Timestamp.now();
    let version = 0;
    await adminDb.runTransaction(async (tx) => {
      const prev = (await tx.get(ref)).data();
      version = ((prev?.version as number) || 0) + 1;
      tx.set(ref, {
        ownerId,
        propertyId,
        ...clean,
        version,
        updatedAt: now,
        updatedBy: actorUid,
        ...(prev ? { previous: { selected: prev.selected ?? [], custom: prev.custom ?? [], timings: prev.timings ?? {}, version: prev.version ?? 0, updatedAt: prev.updatedAt ?? null } } : {}),
      });
      tx.set(adminDb.collection('audit_logs').doc(), {
        actorUid,
        actorRole: actorUid === ownerId ? 'owner' : 'staff',
        action: 'update_house_rules',
        targetType: 'property',
        targetId: propertyId,
        ownerId,
        version,
        createdAt: now,
      });
    });
    return { ...clean, version, updatedAt: now.toDate().toISOString(), lines };
  }

  /** What a prospective resident sees before asking to join (null = no rules set). */
  async publicFor(propertyId: string, ownerId: string): Promise<{ version: number; lines: string[] } | null> {
    const snap = await adminDb.collection('house_rules').doc(propertyId).get();
    const d = snap.data();
    if (!d || d.ownerId !== ownerId || !d.version) return null;
    return { version: d.version as number, lines: ruleLines(cleanRules(d), { noticePeriodDays: await this.noticeDays(ownerId) }) };
  }

  /** The rules for a stay + whether it has accepted the current version. */
  async forStay(tenant: Pick<Tenant, 'ownerId' | 'propertyId'> & { rulesAcceptance?: RulesAcceptance | null }) {
    const pub = await this.publicFor(tenant.propertyId || tenant.ownerId, tenant.ownerId);
    if (!pub) return null;
    return {
      version: pub.version,
      lines: pub.lines,
      accepted: tenant.rulesAcceptance ?? null,
      needsAcceptance: needsAcceptance(pub.version, tenant.rulesAcceptance),
    };
  }

  /** Record that a stay accepted `version` (must be the current one). */
  async acceptForStay(tenantId: string, version: number, via: RulesAcceptance['via']): Promise<RulesAcceptance> {
    const tenantRef = adminDb.collection('tenants').doc(tenantId);
    const tSnap = await tenantRef.get();
    const t = tSnap.data() as (Tenant & { rulesAcceptance?: RulesAcceptance; rulesAcceptanceHistory?: RulesAcceptance[] }) | undefined;
    if (!t || t.deletedAt || t.moveOutDate) throw new AppError(404, 'Stay not found');
    const pub = await this.publicFor(t.propertyId || t.ownerId, t.ownerId);
    if (!pub) throw new AppError(400, 'This PG has no house rules to accept.');
    if (version !== pub.version) throw new AppError(409, 'The PG just updated its rules — please read them again.', 'RULES_CHANGED');
    const acceptance: RulesAcceptance = { version, at: new Date().toISOString(), via };
    await tenantRef.update({
      rulesAcceptance: acceptance,
      rulesAcceptanceHistory: [...(t.rulesAcceptanceHistory ?? []), acceptance].slice(-20),
    });
    return acceptance;
  }
}

export const houseRulesService = new HouseRulesService();
