/**
 * Weekly mess (food) menu — shared shape + helpers (roadmap, 8 Dec 2026).
 * One menu per PG (property); residents see today's meals on their stay page.
 */
export const MENU_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const MENU_MEALS = ['breakfast', 'lunch', 'snacks', 'dinner'] as const;
export type MenuDay = (typeof MENU_DAYS)[number];
export type MenuMeal = (typeof MENU_MEALS)[number];
export type WeeklyMenu = Record<MenuDay, Record<MenuMeal, string>>;

export const DAY_LABEL: Record<MenuDay, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
export const MEAL_LABEL: Record<MenuMeal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', snacks: 'Snacks', dinner: 'Dinner' };
export const MENU_TEXT_MAX = 120;

export function emptyMenu(): WeeklyMenu {
  return Object.fromEntries(MENU_DAYS.map((d) => [d, Object.fromEntries(MENU_MEALS.map((m) => [m, '']))])) as WeeklyMenu;
}

/** Keep only known days/meals, trimmed and length-capped strings. */
export function cleanMenu(input: unknown): WeeklyMenu {
  const out = emptyMenu();
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, Record<string, unknown>>;
  for (const d of MENU_DAYS) {
    for (const m of MENU_MEALS) {
      const v = src[d]?.[m];
      out[d][m] = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, MENU_TEXT_MAX) : '';
    }
  }
  return out;
}

/** Today's day key in India (Asia/Kolkata). */
export function todayMenuDay(now: Date = new Date()): MenuDay {
  const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' }).format(now).toLowerCase().slice(0, 3);
  return (MENU_DAYS as readonly string[]).includes(wd) ? (wd as MenuDay) : 'mon';
}

export const menuIsEmpty = (m: WeeklyMenu) => MENU_DAYS.every((d) => MENU_MEALS.every((k) => !m[d][k]));
