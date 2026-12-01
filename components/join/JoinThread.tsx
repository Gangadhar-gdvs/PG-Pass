'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SendHorizontal } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiGet, apiPost } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';

interface ThreadMessage {
  id: string;
  from: 'owner' | 'resident';
  text: string;
  createdAt: string | null;
  mine: boolean;
}

interface ThreadData {
  status: string;
  canMessage: boolean;
  messages: ThreadMessage[];
}

const POLL_MS = 10_000;

function timeOf(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * The owner ⇄ resident conversation on one join request. Used by BOTH sides
 * (`/requests` for owners, `/resident/requests` for residents) — the server
 * decides who "mine" is and who may read/write. Refreshes every 10 s while open;
 * the server-only collection is never read from the browser.
 */
export function JoinThread({
  requestId,
  otherPartyLabel,
  emptyHint,
  onChanged,
}: {
  requestId: string;
  /** e.g. the resident's name (owner side) or the PG name (resident side). */
  otherPartyLabel: string;
  emptyHint?: string;
  /** Called after a send/refresh so the parent can refresh unread badges. */
  onChanged?: () => void;
}) {
  const [data, setData] = useState<ThreadData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const logRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await apiGet<ThreadData>(`/api/join-requests/${encodeURIComponent(requestId)}/messages`);
      setData(next);
      setError(null);
    } catch (e: unknown) {
      setError(errorMessage(e, 'Couldn’t load messages.'));
    }
  }, [requestId]);

  useEffect(() => {
    let active = true;
    const tick = () => {
      if (active && document.visibilityState === 'visible') void load();
    };
    queueMicrotask(tick); // first load after commit
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [load]);

  const count = data?.messages.length ?? 0;
  // Scroll the message list itself (scrollIntoView could also scroll the page /
  // drawer behind it on iOS).
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await apiPost(`/api/join-requests/${encodeURIComponent(requestId)}/messages`, { text });
      setDraft(''); // only cleared on success — a failed send keeps the text
      await load();
      onChanged?.();
    } catch (err: unknown) {
      toast.error(errorMessage(err, 'Message not sent. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  if (error && !data) return <LoadError message={error} onRetry={load} title="Couldn’t load the conversation" />;
  if (!data) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-10 w-2/3 rounded-2xl" />
        <Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={logRef}
        className="max-h-[48vh] min-h-[120px] space-y-2 overflow-y-auto rounded-2xl bg-white/60 p-3"
        role="log"
        aria-live="polite"
        aria-label={`Conversation with ${otherPartyLabel}`}
      >
        {data.messages.length === 0 ? (
          <p className="py-6 text-center text-[13px] font-medium text-muted">
            {emptyHint || `No messages yet. Say hello to ${otherPartyLabel}.`}
          </p>
        ) : (
          data.messages.map((m) => (
            <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-[14px] leading-snug shadow-sm ${
                  m.mine ? 'bg-brand text-white rounded-br-md' : 'bg-white text-ink rounded-bl-md border border-line'
                }`}
              >
                <span className="sr-only">{m.mine ? 'You' : otherPartyLabel}: </span>
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                <p className={`mt-0.5 text-[10.5px] font-semibold ${m.mine ? 'text-white/75' : 'text-muted'}`}>
                  {timeOf(m.createdAt)}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      {data.canMessage ? (
        <form onSubmit={send} className="flex items-end gap-2">
          <label htmlFor={`msg-${requestId}`} className="sr-only">
            Message {otherPartyLabel}
          </label>
          <textarea
            id={`msg-${requestId}`}
            rows={2}
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Message ${otherPartyLabel}…`}
            className="min-h-11 flex-1 resize-none rounded-2xl border border-line bg-white px-3.5 py-2.5 text-[14px] text-ink outline-none focus:border-brand-300 focus:ring-2 focus:ring-brand-100"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-md disabled:opacity-50 press"
          >
            <SendHorizontal className="h-5 w-5" />
          </button>
        </form>
      ) : (
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-[12.5px] font-semibold text-ink-2">
          {data.status === 'pending'
            ? 'Messages open once the owner accepts the request.'
            : 'This request is closed — the conversation is read-only.'}
        </p>
      )}
    </div>
  );
}
