/**
 * PG house rules & terms (8 Dec 2026). Each PG (property) has its own rules:
 *  - timings (gate closing, visitor hours, quiet hours),
 *  - rules ticked from a default catalogue (sensible ones pre-ticked),
 *  - the owner's own extra rules.
 * Every save is a new `version`. A resident must accept the current version
 * before sending a join request; residents already living there accept it in
 * their app / pass page, and again whenever the owner changes the rules.
 * Pure — shared by the services, the owner editor and the resident screens.
 */

export type RuleCategory = 'conduct' | 'visitors' | 'safety' | 'payments' | 'moveout' | 'facilities';

export const RULE_CATEGORY_LABEL: Record<RuleCategory, string> = {
  conduct: 'Conduct',
  visitors: 'Visitors',
  safety: 'Safety & security',
  payments: 'Rent & deposit',
  moveout: 'Moving out',
  facilities: 'Rooms & facilities',
};

export const RULE_CATALOG: ReadonlyArray<{ id: string; category: RuleCategory; text: string; defaultOn: boolean }> = [
  { id: 'no-smoking', category: 'conduct', text: 'Smoking is not allowed inside the PG.', defaultOn: true },
  { id: 'no-alcohol-drugs', category: 'conduct', text: 'Alcohol and drugs are not allowed on the premises.', defaultOn: true },
  { id: 'respect', category: 'conduct', text: 'Treat staff and other residents with respect. Harassment of any kind leads to eviction.', defaultOn: true },
  { id: 'quiet', category: 'conduct', text: 'Keep noise low, especially during quiet hours.', defaultOn: true },
  { id: 'no-pets', category: 'conduct', text: 'Pets are not allowed.', defaultOn: false },
  { id: 'visitors-common', category: 'visitors', text: 'Visitors are allowed only during visitor hours and only in the common area.', defaultOn: true },
  { id: 'no-overnight-guests', category: 'visitors', text: 'Overnight guests are not allowed without the owner’s permission.', defaultOn: true },
  { id: 'visitor-register', category: 'visitors', text: 'Every visitor must be entered in the visitor register.', defaultOn: false },
  { id: 'id-proof', category: 'safety', text: 'Submit a valid ID proof at move-in.', defaultOn: true },
  { id: 'late-inform', category: 'safety', text: 'Inform the warden if you will return after the gate closes or stay out overnight.', defaultOn: true },
  { id: 'no-room-appliances', category: 'safety', text: 'Cooking and heating appliances (induction, heater, kettle) are not allowed in rooms.', defaultOn: false },
  { id: 'no-tampering', category: 'safety', text: 'Do not tamper with electrical fittings, locks or fire-safety equipment.', defaultOn: true },
  { id: 'rent-due', category: 'payments', text: 'Pay rent by the due date every month; late fees apply as set by the PG.', defaultOn: true },
  { id: 'deposit-refund', category: 'payments', text: 'The security deposit is refunded at move-out after deducting unpaid dues and damages.', defaultOn: true },
  { id: 'no-subletting', category: 'payments', text: 'Your bed cannot be sublet or shared with anyone else.', defaultOn: true },
  { id: 'notice-period', category: 'moveout', text: 'Give the PG’s notice period before moving out; otherwise it may be adjusted from the deposit.', defaultOn: true },
  { id: 'room-condition', category: 'moveout', text: 'Hand the room back in the condition you received it.', defaultOn: true },
  { id: 'save-power', category: 'facilities', text: 'Switch off lights, fans and AC when you leave the room.', defaultOn: true },
  { id: 'clean', category: 'facilities', text: 'Keep your room and shared areas clean.', defaultOn: true },
  { id: 'damage', category: 'facilities', text: 'Damage to PG property is charged to the resident responsible.', defaultOn: true },
  { id: 'food-dining', category: 'facilities', text: 'Meals are served in the dining area at the set times.', defaultOn: false },
];

const CATALOG_IDS = new Set(RULE_CATALOG.map((r) => r.id));
export const DEFAULT_SELECTED = RULE_CATALOG.filter((r) => r.defaultOn).map((r) => r.id);
export const CUSTOM_RULES_MAX = 25;
export const RULE_TEXT_MAX = 200;

export interface RuleTimings {
  gateClose?: string; // HH:MM (24h)
  visitorsFrom?: string;
  visitorsTo?: string;
  quietFrom?: string;
  quietTo?: string;
}

export interface HouseRules {
  selected: string[];
  custom: string[];
  timings: RuleTimings;
  /** 0 = never saved (defaults shown to the owner, nothing to accept yet). */
  version: number;
  updatedAt: string | null;
}

export interface RulesAcceptance {
  version: number;
  /** ISO timestamp. */
  at: string;
  via: 'join_request' | 'resident_app' | 'pass';
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = (v: unknown) => (typeof v === 'string' && TIME_RE.test(v) ? v : undefined);

export function defaultRules(): HouseRules {
  return { selected: [...DEFAULT_SELECTED], custom: [], timings: { gateClose: '22:30', quietFrom: '22:30', quietTo: '06:00', visitorsFrom: '10:00', visitorsTo: '20:00' }, version: 0, updatedAt: null };
}

/** Validate an owner's edit: known rule ids, trimmed custom rules, HH:MM times. */
export function cleanRules(input: { selected?: unknown; custom?: unknown; timings?: unknown }): Pick<HouseRules, 'selected' | 'custom' | 'timings'> {
  const selected = Array.isArray(input.selected) ? Array.from(new Set(input.selected.filter((x): x is string => typeof x === 'string' && CATALOG_IDS.has(x)))) : [];
  const custom = Array.isArray(input.custom)
    ? input.custom
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim().replace(/\s+/g, ' ').slice(0, RULE_TEXT_MAX))
        .filter(Boolean)
        .slice(0, CUSTOM_RULES_MAX)
    : [];
  const t = (input.timings && typeof input.timings === 'object' ? input.timings : {}) as Record<string, unknown>;
  const timings: RuleTimings = {};
  for (const k of ['gateClose', 'visitorsFrom', 'visitorsTo', 'quietFrom', 'quietTo'] as const) {
    const v = time(t[k]);
    if (v) timings[k] = v;
  }
  return { selected, custom, timings };
}

/** "22:30" → "10:30 pm". */
export function formatTime12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** The rules as residents read them: timings first, then ticked, then custom. */
export function ruleLines(r: Pick<HouseRules, 'selected' | 'custom' | 'timings'>, opts: { noticePeriodDays?: number } = {}): string[] {
  const out: string[] = [];
  const t = r.timings || {};
  if (t.gateClose) out.push(`The main gate closes at ${formatTime12(t.gateClose)}.`);
  if (t.visitorsFrom && t.visitorsTo) out.push(`Visitor hours: ${formatTime12(t.visitorsFrom)} – ${formatTime12(t.visitorsTo)}.`);
  if (t.quietFrom && t.quietTo) out.push(`Quiet hours: ${formatTime12(t.quietFrom)} – ${formatTime12(t.quietTo)}.`);
  const sel = new Set(r.selected);
  for (const rule of RULE_CATALOG) {
    if (!sel.has(rule.id)) continue;
    out.push(rule.id === 'notice-period' && opts.noticePeriodDays ? `Give ${opts.noticePeriodDays} days’ notice before moving out; otherwise it may be adjusted from the deposit.` : rule.text);
  }
  out.push(...r.custom);
  return out;
}

/** Has this stay accepted the PG's current rules? (No saved rules → nothing to accept.) */
export function needsAcceptance(currentVersion: number, accepted?: Pick<RulesAcceptance, 'version'> | null): boolean {
  return currentVersion > 0 && (accepted?.version ?? 0) < currentVersion;
}
