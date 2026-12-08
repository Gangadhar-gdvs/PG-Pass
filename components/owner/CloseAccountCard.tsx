'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiDelete, apiPost } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import { SectionCard } from '@/components/ui/dashboard-kit';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';

/**
 * "Close my PG account" (DPDP, roadmap 8 Dec 2026). A REQUEST to the PGPass
 * admin — residents' rent and deposit records are involved — who exports the
 * owner's data for them and then closes the account. Nothing is deleted here.
 */
export function CloseAccountCard({ requested, onChange }: { requested: boolean; onChange: (requested: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (reason.trim().length < 3 || busy) return;
    setBusy(true);
    try {
      await apiPost('/api/owners/closure-request', { reason: reason.trim() });
      toast.success('Request sent. The PGPass team will contact you before anything is closed.');
      setOpen(false);
      onChange(true);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not send the request'));
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async () => {
    setBusy(true);
    try {
      await apiDelete('/api/owners/closure-request');
      toast.success('Closure request withdrawn');
      onChange(false);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not withdraw the request'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Close my PG account" icon="alert" bodyClassName="space-y-3">
      {requested ? (
        <>
          <p className="text-[13.5px] font-medium text-ink-2">
            You asked to close this account. The PGPass team will contact you, give you a copy of your data, and only then close it. Your account works normally until then.
          </p>
          <Button variant="outline" onClick={withdraw} disabled={busy}>
            Withdraw request
          </Button>
        </>
      ) : open ? (
        <>
          <Textarea label="Why are you leaving?" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" onClick={send} disabled={reason.trim().length < 3 || busy}>
              Send closure request
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[13.5px] font-medium text-muted">
            Stopping PGPass? We’ll export your residents, bills and deposits for you first. Residents keep access to their own payment history.
          </p>
          <Button variant="outline" onClick={() => setOpen(true)}>
            Request account closure
          </Button>
        </>
      )}
    </SectionCard>
  );
}
