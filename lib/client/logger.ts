/**
 * Client-Side Error & Diagnostic Reporter
 * Transmits runtime errors to /api/logs for real-time admin monitoring.
 */

export interface ClientErrorPayload {
  message: string;
  code?: string;
  route?: string;
  details?: Record<string, unknown> | string;
  error?: unknown;
}

// Per page-load de-dupe (scale audit S10): the same error is sent at most once
// every 10 minutes, and a tab sends at most 20 reports in total — a render loop
// must not turn every open phone into a log firehose.
const SENT = new Map<string, number>();
const REPEAT_MS = 10 * 60 * 1000;
const MAX_REPORTS_PER_PAGE = 20;
let reportsSent = 0;

/** Should this report be sent now? Exported for tests. */
export function shouldSendReport(key: string, now: number = Date.now()): boolean {
  if (reportsSent >= MAX_REPORTS_PER_PAGE) return false;
  const last = SENT.get(key);
  if (last !== undefined && now - last < REPEAT_MS) return false;
  SENT.set(key, now);
  reportsSent++;
  return true;
}

export async function reportClientError(payload: ClientErrorPayload): Promise<void> {
  try {
    const route0 = payload.route || (typeof window !== 'undefined' ? window.location.pathname : '');
    if (!shouldSendReport(`${payload.code || ''}|${payload.message}|${route0}`)) return;
    const stack = payload.error instanceof Error ? payload.error.stack : undefined;
    const body = {
      level: 'error',
      source: 'client',
      message: payload.message,
      code: payload.code,
      route: payload.route || (typeof window !== 'undefined' ? window.location.pathname : ''),
      details: payload.details,
      stack,
      userAgent: typeof window !== 'undefined' ? window.navigator.userAgent : '',
    };

    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
      await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      });
    }
  } catch (loggingErr) {
    // Fail silently on the client so user experience is never degraded
    console.warn('Could not transmit error report:', loggingErr);
  }
}
