'use client';

import { useEffect, useState } from 'react';
import { X, Download } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'pgp_install_dismissed';

/**
 * A slim, dismissible "Install PGPass" banner for OWNERS — turns the web app
 * into a home-screen app in one tap. Residents are intentionally NOT shown this
 * (their whole value prop is "no install, open the link"), so mount this only in
 * the owner shell.
 *
 * Shows only when the browser fires `beforeinstallprompt` (installable + not
 * already installed) and the owner hasn't dismissed it. Fully self-contained.
 */
export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Already installed (standalone) → never show.
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      // iOS Safari
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) return;

    let dismissed = false;
    try {
      dismissed = sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      /* storage blocked — treat as not dismissed */
    }
    if (dismissed) return;

    const onPrompt = (e: Event) => {
      e.preventDefault(); // stop Chrome's mini-infobar; we show our own
      setDeferred(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);

    // Hide once installed.
    const onInstalled = () => setVisible(false);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice.catch(() => ({}));
    setDeferred(null);
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-30 mx-auto w-[min(92%,26rem)] md:bottom-4">
      <div className="app-card flex items-center gap-3 rounded-[22px] border border-white/90 px-3.5 py-2.5 shadow-[0_18px_40px_-16px_rgba(70,40,160,0.45)]">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[image:var(--grad-brand-soft)]">
          <Download className="h-5 w-5 text-brand" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-bold leading-tight text-ink">Install PGPass</p>
          <p className="truncate text-[12px] font-medium text-muted">Add to your home screen for a full-screen app.</p>
        </div>
        <button
          type="button"
          onClick={install}
          className="shrink-0 rounded-full bg-[image:var(--grad-brand)] px-3.5 py-2 text-[12.5px] font-bold text-white press"
        >
          Install
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-faint hover:text-ink-2 press"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
