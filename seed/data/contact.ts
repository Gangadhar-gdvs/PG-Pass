import { createHash, randomInt } from 'node:crypto';

/**
 * Contact details for the demo data.
 *
 * Email addresses use the formats real people pick (name.surname, name+year,
 * name_surname…). The DOMAIN defaults to the reserved `example.com` (RFC 2606):
 * on @gmail.com these would be real strangers' inboxes, and a "forgot
 * password" on staging would email them. Set SEED_EMAIL_DOMAIN to a domain you
 * own to receive those mails yourself. Phone numbers are well-formed
 * Indian mobiles; the seed run switches every SMS / email / Gmail sender off.
 */
export const EMAIL_DOMAIN = (process.env.SEED_EMAIL_DOMAIN || 'example.com').toLowerCase();
// Public mail providers are refused: those inboxes belong to real people, and a
// re-seed wipes demo accounts — it must never be able to match a real user.
const PUBLIC_MAIL = /^(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|aol|proton|protonmail|rediffmail|zoho)\./;
if (PUBLIC_MAIL.test(EMAIL_DOMAIN)) {
  throw new Error(`SEED_EMAIL_DOMAIN=${EMAIL_DOMAIN} is a public mail provider. Use a domain you own (or the default example.com).`);
}
export const email = (local: string) => `${local}@${EMAIL_DOMAIN}`;

const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * A Firebase-Auth-style UID: 28 characters of [A-Za-z0-9], exactly the shape
 * Firebase generates. Derived from a stable key so a re-seed finds (and
 * replaces) the previous demo accounts, but it reads like any real UID.
 */
export function firebaseUid(key: string): string {
  const bytes = createHash('sha512').update(`pgpass-demo-seed:${key}`).digest(); // 64 bytes
  return Array.from(bytes.subarray(0, 28), (b) => B62[b % 62]).join('');
}

/**
 * A strong random password per account (never shared, never in the repo):
 * 14 characters with upper, lower, digit and symbol. Generated fresh on every
 * run and written only to the git-ignored seed/output credentials file.
 */
export function strongPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '@#$%&*!?'];
  const all = sets.join('');
  const chars = sets.map((set) => set[randomInt(set.length)]);
  while (chars.length < 14) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** Stable, hash-derived 12-digit UPI UTR for a label (same label → same UTR). */
export function utr(label: string): string {
  let h = 2166136261;
  for (const c of label) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const a = String(h).padStart(10, '0').slice(-8);
  return `4${(label.length % 9) + 1}${a}${String((h >>> 7) % 100).padStart(2, '0')}`.slice(0, 12);
}

/** Stable Indian mobile number from a label (6–9 prefix, 10 digits). */
export function mobile(label: string): string {
  let h = 5381;
  for (const c of label) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  const first = ['9', '8', '7', '6'][h % 4];
  return `${first}${String(h).padStart(9, '7').slice(-9)}`;
}
