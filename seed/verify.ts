/**
 * Isolation checks run after every seed, through the PRODUCTION read services
 * (the same calls the API routes make for a signed-in user). The seed fails if
 * any check fails — no demo dataset is ever left in a state that leaks data.
 */
import { adminDb } from '@/lib/server/firebase-admin';
import { residentsService } from '@/lib/server/services/residents.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { rentService } from '@/lib/server/services/rent.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import type { Tenant } from '@/types';

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const refused = (p: Promise<unknown>) =>
  p.then(
    () => false,
    () => true
  );

export async function verifyIsolation(input: {
  owners: Array<{ key: string; uid: string }>;
  residents: Array<{ key: string; uid: string; name: string; email: string; samePasswordAs?: string }>;
  passwords: Map<string, string>;
  passPair: Array<{ tenantId: string; token: string; pin: string }>;
}): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  const ownerIds = input.owners.map((o) => o.uid);

  // 1. Unique logins.
  const emails = input.residents.map((r) => r.email.toLowerCase());
  add('Every email is unique', new Set(emails).size === emails.length, `${emails.length} resident emails`);
  const pw = [...input.passwords.entries()];
  const twins = input.residents.filter((r) => r.samePasswordAs).length;
  add('Passwords are unique per account (except the deliberate same-password pair)', new Set(pw.map(([, p]) => p)).size === pw.length - twins, `${pw.length} accounts, ${twins} deliberate twin`);

  // 2. Each resident sees ONLY their own stays, and at most one current stay.
  const staysByUid = new Map<string, Tenant[]>();
  for (const r of input.residents) staysByUid.set(r.uid, await residentsService.myTenancies(r.uid).catch(() => []));
  const foreign = [...staysByUid.entries()].flatMap(([uid, ts]) => ts.filter((t) => t.residentUid !== uid));
  add("A resident's app shows only stays linked to that account", foreign.length === 0, foreign.length ? `${foreign.length} foreign stays` : `${input.residents.length} accounts checked`);
  const multi = [...staysByUid.entries()].filter(([, ts]) => ts.filter((t) => !t.moveOutDate && !t.deletedAt).length > 1);
  add('No account has two current stays', multi.length === 0, multi.length ? multi.map(([u]) => u).join(', ') : 'one current stay at most');

  // 3. Same name + same password, different people → no cross access.
  for (const r of input.residents.filter((x) => x.samePasswordAs)) {
    const twin = input.residents.find((x) => x.key === r.samePasswordAs)!;
    const mine = staysByUid.get(r.uid) ?? [];
    const theirs = staysByUid.get(twin.uid) ?? [];
    const overlap = mine.some((a) => theirs.some((b) => b.id === a.id));
    const crossA = theirs[0] ? await refused(residentsService.assertOwnTenant(r.uid, theirs[0].id)) : true;
    const crossB = mine[0] ? await refused(residentsService.assertOwnTenant(twin.uid, mine[0].id)) : true;
    add(`"${r.name}" ×2 with the same password stay separate`, r.uid !== twin.uid && !overlap && crossA && crossB, `${mine.length} vs ${theirs.length} stays, cross-open refused both ways`);
  }

  // 4. Same name + same phone (same PIN) pass-only residents → each pass opens only its own stay.
  if (input.passPair.length === 2) {
    const [a, b] = input.passPair;
    const sa = await verifyPortalSession(a.token, a.pin);
    const sb = await verifyPortalSession(b.token, b.pin);
    add('Two residents with the same name and PIN: each pass opens only its own stay', sa.tenantId === a.tenantId && sb.tenantId === b.tenantId && a.tenantId !== b.tenantId, 'tokens differ, PINs equal');
  }

  // 5. Owners can't read another owner's residents, bills or beds by id.
  let attempts = 0;
  let leaks = 0;
  const sample = async (col: string, ownerId: string) =>
    (await adminDb.collection(col).where('ownerId', '==', ownerId).limit(1).get()).docs[0]?.id;
  for (const victim of ownerIds) {
    const [t, r, b] = await Promise.all([sample('tenants', victim), sample('rent_records', victim), sample('beds', victim)]);
    for (const other of ownerIds.filter((o) => o !== victim)) {
      for (const [id, read] of [
        [t, (x: string) => tenantsService.getTenant(x, other)],
        [r, (x: string) => rentService.getRentRecord(x, other)],
        [b, (x: string) => bedsService.getBed(x, other)],
      ] as const) {
        if (!id) continue;
        attempts++;
        if (!(await refused(read(id)))) leaks++;
      }
    }
  }
  add("No owner can open another owner's residents, bills or beds", leaks === 0, `${attempts} cross-owner reads refused`);

  // 6. Stored links agree: every bill / bed points at a resident of the SAME owner.
  let bad = 0;
  let seen = 0;
  for (let i = 0; i < ownerIds.length; i += 10) {
    const owners = ownerIds.slice(i, i + 10);
    const [tenants, bills, beds] = await Promise.all(
      ['tenants', 'rent_records', 'beds'].map((c) => adminDb.collection(c).where('ownerId', 'in', owners).get())
    );
    const ownerOfTenant = new Map(tenants.docs.map((d) => [d.id, d.data().ownerId as string]));
    for (const d of bills.docs) {
      seen++;
      if (ownerOfTenant.get(d.data().tenantId) !== d.data().ownerId) bad++;
    }
    for (const d of beds.docs) {
      const tid = d.data().tenantId as string | null;
      if (!tid) continue;
      seen++;
      if (ownerOfTenant.get(tid) !== d.data().ownerId) bad++;
    }
  }
  add('Every bill and occupied bed belongs to a resident of the same owner', bad === 0, `${seen} links checked`);

  return checks;
}
