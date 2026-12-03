'use client';

/**
 * Page scroll lock for overlays (menu sheets, drawers, dialogs).
 *
 * `body { overflow: hidden }` alone does NOT stop touch scrolling on iOS
 * Safari, so swiping inside an open sheet scrolled the page behind it. This pins
 * the body with `position: fixed` at the current scroll offset (works on every
 * mobile browser) and restores the exact scroll position on release.
 *
 * Counted: nested overlays (a drawer opened from a sheet, a confirm dialog over
 * a drawer) keep the page locked until the LAST one closes.
 */
let locks = 0;
let savedScrollY = 0;
let savedLocation = '';
let savedStyles: Partial<Record<'position' | 'top' | 'left' | 'right' | 'width' | 'overflow', string>> = {};

export function lockPageScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  locks += 1;
  if (locks === 1) {
    const body = document.body;
    savedScrollY = window.scrollY;
    savedLocation = window.location.pathname;
    savedStyles = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
    };
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
  }

  let released = false;
  return () => {
    if (released) return; // idempotent per lock
    released = true;
    locks = Math.max(0, locks - 1);
    if (locks === 0) {
      const body = document.body;
      body.style.position = savedStyles.position ?? '';
      body.style.top = savedStyles.top ?? '';
      body.style.left = savedStyles.left ?? '';
      body.style.right = savedStyles.right ?? '';
      body.style.width = savedStyles.width ?? '';
      body.style.overflow = savedStyles.overflow ?? '';
      // Back to where the user was — but only on the SAME page. Closing a menu
      // by tapping one of its links releases the lock while the next page is
      // rendering; restoring the old offset there opened it mid-page.
      if (window.location.pathname === savedLocation) {
        window.scrollTo(0, savedScrollY);
      } else {
        window.scrollTo(0, 0);
      }
    }
  };
}
