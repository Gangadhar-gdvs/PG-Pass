'use client';

import { useEffect, useState } from 'react';

/**
 * True once the window has scrolled past `threshold` px. Used to toggle the
 * global header from transparent (at the top of the page, blending in like a
 * navbar) to a solid branded background while scrolling.
 *
 * The page's scroll container is the window/body (the app's <main> uses
 * `overflow-x-clip`, not a scroll box), so a plain window scroll listener is
 * correct. SSR-safe: initial `false` matches the server render (top of page),
 * so there's no hydration mismatch. Throttled via requestAnimationFrame.
 */
export function useScrolled(threshold = 8): boolean {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let ticking = false;
    const update = () => {
      ticking = false;
      setScrolled((prev) => {
        const next = window.scrollY > threshold;
        return prev === next ? prev : next;
      });
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    };
    // Catch a restored scroll position on mount.
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [threshold]);

  return scrolled;
}
