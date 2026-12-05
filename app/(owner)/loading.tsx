import { PageLoadingSkeleton } from '@/components/ui/page-loading';

/**
 * Route-level loading UI for the whole owner area.
 *
 * WHY THIS EXISTS: without a `loading.tsx`, the App Router keeps the PREVIOUS
 * page on screen while it fetches the next route's RSC payload — so tapping a
 * bottom-tab highlighted the new tab instantly but the content lingered on the
 * old page for a beat, then "jumped". This file adds a Suspense boundary: the
 * instant you navigate, the content area swaps to this skeleton (the shell —
 * tab bar + top bar — stays mounted), then the real page streams in. No more
 * "shows the previous page for a few seconds" / "tab moved but page didn't".
 *
 * Shape is a neutral page scaffold (a plain page heading + a stat row + a list)
 * that reads as "this page is loading" for every owner page without matching
 * any single one exactly. The global app bar stays mounted above this, so the
 * skeleton is just the in-content heading (plain, matching PageHeader — no
 * frosted bar) plus body.
 */
export default function OwnerAreaLoading() {
  return <PageLoadingSkeleton />;
}
