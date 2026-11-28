'use client';

import React from 'react';
import { LayoutGrid } from 'lucide-react';
import type { AdminTab, AdminTabDef } from './adminTypes';

/**
 * Phone bottom navigation for the admin console — same look as the shared
 * `BottomTabBar` (glass bar, rounded top, labelled icons, violet underline,
 * centre gradient FAB with a white halo) but driven by the console's tab
 * state instead of routes. The FAB selects the dashboard (telemetry) tab.
 */
export function AdminBottomNav({
  tabs,
  activeTab,
  onSelect,
}: {
  tabs: AdminTabDef[];
  activeTab: AdminTab;
  onSelect: (id: AdminTab) => void;
}) {
  const center = tabs.find((t) => t.id === 'telemetry');
  const rest = tabs.filter((t) => t.id !== 'telemetry');
  const leftCount = center ? Math.ceil(rest.length / 2) : rest.length;
  const left = rest.slice(0, leftCount);
  const right = rest.slice(leftCount);

  const renderTab = (t: AdminTabDef) => {
    const active = t.id === activeTab;
    const Icon = t.icon;
    return (
      <button
        key={t.id}
        type="button"
        onClick={() => onSelect(t.id)}
        aria-current={active ? 'page' : undefined}
        aria-label={t.count !== undefined ? `${t.short} (${t.count})` : t.short}
        className="flex min-h-[52px] flex-1 justify-center press"
      >
        {/* min-w-0 (not a fixed 56px floor): with 4 side tabs + the centre FAB a
            fixed floor could exceed a 320px viewport. The flex-1 button already
            provides the tap area, so the label just truncates instead. */}
        <span className="relative flex min-w-0 flex-col items-center justify-center gap-1 px-0.5 pt-1 pb-2">
          <span className={`relative ${active ? 'text-brand' : 'text-muted'}`}>
            <Icon
              className="h-6 w-6"
              strokeWidth={active ? 2.3 : 2}
              fill={active ? 'currentColor' : 'none'}
              fillOpacity={active ? 0.16 : 0}
            />
            {t.count !== undefined && (
              <span
                aria-hidden="true"
                className={`absolute -right-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold text-white ring-2 ring-white font-mono-numbers ${
                  t.countTone === 'danger' ? 'bg-danger' : 'bg-[image:var(--grad-brand)]'
                }`}
              >
                {t.count}
              </span>
            )}
          </span>
          <span className={`max-w-full truncate text-[11px] leading-none ${active ? 'font-bold text-brand-700' : 'font-semibold text-muted'}`}>
            {t.short}
          </span>
          <span
            aria-hidden="true"
            className={`absolute -bottom-0.5 h-[3px] rounded-full bg-[image:var(--grad-brand)] transition-all duration-300 ${
              active ? 'w-9 opacity-100' : 'w-0 opacity-0'
            }`}
          />
        </span>
      </button>
    );
  };

  const centerActive = activeTab === 'telemetry';

  return (
    <nav className="md:hidden fixed inset-x-0 bottom-0 z-40" aria-label="Admin sections">
      <div
        className="relative flex items-end rounded-t-[26px] border-t border-[#EEE8FD] bg-white px-1.5 pt-2 shadow-[0_-10px_30px_-14px_rgba(70,40,160,0.30)]"
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {center ? (
          <>
            <div className="flex flex-1 items-end justify-around">{left.map(renderTab)}</div>
            <div className="flex flex-col items-center px-1.5 pb-2">
              <button
                type="button"
                onClick={() => onSelect('telemetry')}
                aria-label={center.short}
                aria-current={centerActive ? 'page' : undefined}
                className="relative grid h-12 w-12 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-[0_10px_20px_-8px_rgba(106,43,234,0.65),inset_0_1px_0_rgba(255,255,255,0.35)] ring-4 ring-brand-50 press"
              >
                <span aria-hidden="true" className="absolute inset-x-2.5 top-1 h-1/3 rounded-full bg-white/25 blur-[2px]" />
                <LayoutGrid className="relative h-6 w-6" strokeWidth={2.6} />
              </button>
              <span
                aria-hidden="true"
                className={`mt-1.5 text-[11px] leading-none ${centerActive ? 'font-bold text-brand-700' : 'font-semibold text-muted'}`}
              >
                {center.short}
              </span>
            </div>
            <div className="flex flex-1 items-end justify-around">{right.map(renderTab)}</div>
          </>
        ) : (
          <div className="flex flex-1 items-end justify-around">{rest.map(renderTab)}</div>
        )}
      </div>
    </nav>
  );
}
