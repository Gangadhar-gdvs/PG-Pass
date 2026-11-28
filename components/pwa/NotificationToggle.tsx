'use client';

import React, { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  pushSupported,
  pushPermission,
  enablePush,
  disablePush,
} from '@/lib/client/push';
import toast from 'react-hot-toast';

/**
 * Self-contained push-notification opt-in control. Renders nothing until it has
 * determined support (avoids a flash), then shows an enable/disable button or a
 * "blocked" hint. Safe to mount in any authenticated panel — all push calls are
 * associated with the signed-in user on the server.
 */
export function NotificationToggle() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    pushSupported().then((ok) => {
      if (!active) return;
      setSupported(ok);
      setPermission(pushPermission());
    });
    return () => {
      active = false;
    };
  }, []);

  // Still determining support, or genuinely unsupported → render nothing.
  if (supported === null || supported === false) return null;

  const enabled = permission === 'granted';
  const blocked = permission === 'denied';

  async function handleEnable() {
    setBusy(true);
    try {
      const ok = await enablePush();
      setPermission(pushPermission());
      if (ok) toast.success('Notifications turned on for this device.');
      else if (pushPermission() === 'denied') {
        toast.error('Notifications are blocked. Enable them in your browser settings.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    setBusy(true);
    try {
      await disablePush();
      toast.success('Notifications turned off for this device.');
      // Permission stays 'granted' at the OS level; reflect that we unsubscribed.
      setPermission(pushPermission());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-900">Push notifications</p>
        <p className="mt-0.5 text-sm text-gray-500">
          {blocked
            ? 'Blocked in your browser. Allow notifications in site settings to turn these on.'
            : 'Get alerts on this device for rent, payments and important updates.'}
        </p>
      </div>
      {enabled ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={handleDisable}
          className="shrink-0"
        >
          <BellOff className="mr-1.5 h-4 w-4" />
          Turn off
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          disabled={busy || blocked}
          onClick={handleEnable}
          className="shrink-0"
        >
          <Bell className="mr-1.5 h-4 w-4" />
          Turn on
        </Button>
      )}
    </div>
  );
}
