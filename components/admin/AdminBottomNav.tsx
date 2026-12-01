'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { LayoutGrid, MoreHorizontal, ChevronRight } from 'lucide-react';
import { Drawer } from '@/components/ui/drawer';
import { adminHref } from './adminHref';
import type { AdminNavDef, AdminSection } from './adminTypes';

/** Side tabs that fit a 320px phone next to the centre button. */
const MAX_SIDE_TABS = 4;

/**
 * Phone bottom navigation for the admin console — same look as the shared
 * `BottomTabBar` (glass bar, rounded top, labelled icons, violet underline,
 * centre gradient FAB with a white halo). Items are real route links; the FAB
 * opens the Overview. When an admin can open more pages than fit, the last
 * slot becomes "More", which lists the rest in a bottom sheet.
 */
export function AdminBottomNav({ items, active }: { items: AdminNavDef[]; active: AdminSection }) {
  const [moreOpen, setMoreOpen] = useState(false);

  const center = items.find((t) => t.id === 'overview');
  const rest = items.filter((t) => t.id !== 'overview');
  const visible = rest.length > MAX_SIDE_TABS ? rest.slice(0, MAX_SIDE_TABS - 1) : rest;
  const overflow = rest.length > MAX_SIDE_TABS ? rest.slice(MAX_SIDE_TABS - 1) : [];
  const overflowActive = overflow.some((t) => t.id === active);
  const overflowCount = overflow.reduce((n, t) => n + (t.count || 0), 0);

  const slots: Array<AdminNavDef | 'more'> = overflow.length ? [...visible, 'more'] : visible;
  const leftCount = center ? Math.ceil(slots.length / 2) : slots.length;
  const left = slots.slice(0, leftCount);
  const right = slots.slice(leftCount);

  const tabBody = (
    isActive: boolean,
    Icon: AdminNavDef['icon'],
    label: string,
    count: number | undefined,
    countTone: AdminNavDef['countTone']
  ) => (
    // min-w-0 (not a fixed 56px floor): with 4 side tabs + the centre FAB a
    // fixed floor could exceed a 320px viewport. The flex-1 link already
    // provides the tap area, so the label just truncates instead.
    <span className="relative flex min-w-0 flex-col items-center justify-center gap-1 px-0.5 pt-1 pb-2">
      <span className={`relative ${isActive ? 'text-brand' : 'text-muted'}`}>
        <Icon
          className="h-6 w-6"
          strokeWidth={isActive ? 2.3 : 2}
          fill={isActive ? 'currentColor' : 'none'}
          fillOpacity={isActive ? 0.16 : 0}
        />
        {count !== undefined && count > 0 && (
          <span
            aria-hidden="true"
            className={`absolute -right-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-white font-mono-numbers ${
              countTone === 'danger' ? 'bg-danger' : 'bg-[image:var(--grad-brand)]'
            }`}
          >
            {count}
          </span>
        )}
      </span>
      <span className={`max-w-full truncate text-[11px] leading-none ${isActive ? 'font-bold text-brand-700' : 'font-semibold text-muted'}`}>
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`absolute -bottom-0.5 h-[3px] rounded-full bg-[image:var(--grad-brand)] transition-all duration-300 ${
          isActive ? 'w-9 opacity-100' : 'w-0 opacity-0'
        }`}
      />
    </span>
  );

  const renderSlot = (slot: AdminNavDef | 'more') => {
    if (slot === 'more') {
      return (
        <button
          key="more"
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          aria-label={overflowCount > 0 ? `More sections (${overflowCount})` : 'More sections'}
          className="flex min-h-[52px] flex-1 justify-center press"
        >
          {tabBody(overflowActive, MoreHorizontal, 'More', overflowCount || undefined, 'danger')}
        </button>
      );
    }
    const isActive = slot.id === active;
    return (
      <Link
        key={slot.id}
        href={adminHref(slot.path)}
        aria-current={isActive ? 'page' : undefined}
        aria-label={slot.count ? `${slot.short} (${slot.count})` : slot.short}
        className="flex min-h-[52px] flex-1 justify-center press"
      >
        {tabBody(isActive, slot.icon, slot.short, slot.count, slot.countTone)}
      </Link>
    );
  };

  const centerActive = active === 'overview';

  return (
    <>
      <nav className="md:hidden fixed inset-x-0 bottom-0 z-40" aria-label="Admin sections">
        <div
          className="relative flex items-end rounded-t-[26px] border-t border-[#EEE8FD] bg-white px-1.5 pt-2 shadow-[0_-10px_30px_-14px_rgba(70,40,160,0.30)]"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          {center ? (
            <>
              <div className="flex flex-1 items-end justify-around">{left.map(renderSlot)}</div>
              <div className="flex flex-col items-center px-1.5 pb-2">
                <Link
                  href={adminHref(center.path)}
                  aria-label={center.short}
                  aria-current={centerActive ? 'page' : undefined}
                  className="relative grid h-12 w-12 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-[0_10px_20px_-8px_rgba(106,43,234,0.65),inset_0_1px_0_rgba(255,255,255,0.35)] ring-4 ring-brand-50 press"
                >
                  <span aria-hidden="true" className="absolute inset-x-2.5 top-1 h-1/3 rounded-full bg-white/25 blur-[2px]" />
                  <LayoutGrid className="relative h-6 w-6" strokeWidth={2.6} />
                </Link>
                <span
                  aria-hidden="true"
                  className={`mt-1.5 text-[11px] leading-none ${centerActive ? 'font-bold text-brand-700' : 'font-semibold text-muted'}`}
                >
                  {center.short}
                </span>
              </div>
              <div className="flex flex-1 items-end justify-around">{right.map(renderSlot)}</div>
            </>
          ) : (
            <div className="flex flex-1 items-end justify-around">{slots.map(renderSlot)}</div>
          )}
        </div>
      </nav>

      {overflow.length > 0 && (
        <Drawer isOpen={moreOpen} onClose={() => setMoreOpen(false)} title="More sections" width="sm">
          <div className="divide-y divide-line">
            {overflow.map((t) => {
              const Icon = t.icon;
              const isActive = t.id === active;
              return (
                <Link
                  key={t.id}
                  href={adminHref(t.path)}
                  onClick={() => setMoreOpen(false)}
                  aria-current={isActive ? 'page' : undefined}
                  className="flex min-h-14 items-center gap-3 py-2.5 press"
                >
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${
                      isActive ? 'bg-[image:var(--grad-brand)] text-white' : 'bg-brand-50 text-brand-700'
                    }`}
                  >
                    <Icon className="h-5 w-5" strokeWidth={2.2} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[14.5px] font-bold text-ink">{t.label}</span>
                  {t.count !== undefined && t.count > 0 && (
                    <span
                      className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-bold font-mono-numbers ${
                        t.countTone === 'danger' ? 'bg-danger text-white' : 'bg-brand-100 text-brand-700'
                      }`}
                    >
                      {t.count}
                    </span>
                  )}
                  <ChevronRight className="h-4.5 w-4.5 shrink-0 text-ink-2/60" aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </Drawer>
      )}
    </>
  );
}
