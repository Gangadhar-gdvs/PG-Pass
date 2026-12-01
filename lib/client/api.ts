'use client';

import { apiErrorMessage, readApiError } from '@/lib/utils';
import {
  currentClientPanel,
  getTabSlot,
  installPanelFetchInterceptor,
} from '@/lib/client/tabSession';

/**
 * Single client-side API layer ("middle layer" / interceptor) for every
 * browser → `/api/*` call. Instead of 100+ scattered `fetch()` calls each
 * re-implementing headers, JSON parsing and error handling, route everything
 * through here so cross-cutting behaviour is defined ONCE:
 *
 *   - JSON body + headers set consistently
 *   - non-ok responses throw a user-facing message (via readApiError)
 *   - 403 → PermissionDeniedError (UI shows "no access", not an outage)
 *   - 401 → session-expiry handling in one place (hook below)
 *
 * Usage:
 *   const { tasks } = await apiGet<{ tasks: Task[] }>('/api/tasks');
 *   await apiPost('/api/tasks', { title });
 *   await apiDelete(`/api/tasks/${id}`);
 */

export class PermissionDeniedError extends Error {
  /** Server error code when present (e.g. FEATURE_DISABLED, PERMISSION_DENIED). */
  code?: string;
  constructor(message = "You don't have access to this.", code?: string) {
    super(message);
    this.name = 'PermissionDeniedError';
    this.code = code;
  }
}

export class SessionExpiredError extends Error {
  constructor(message = 'Your session has expired. Please sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

/** Response interceptors run on every API response before it resolves/throws. */
type ResponseInterceptor = (res: Response) => void | Promise<void>;
const responseInterceptors: ResponseInterceptor[] = [];

/** Register a cross-cutting response handler (e.g. redirect-to-login on 401). */
export function addResponseInterceptor(fn: ResponseInterceptor): () => void {
  responseInterceptors.push(fn);
  return () => {
    const i = responseInterceptors.indexOf(fn);
    if (i >= 0) responseInterceptors.splice(i, 1);
  };
}

async function request<T>(method: string, url: string, body?: unknown, init?: RequestInit): Promise<T> {
  installPanelFetchInterceptor();
  const panel = currentClientPanel();
  const slot = getTabSlot(panel);
  const res = await fetch(url, {
    method,
    ...init,
    headers: {
      'X-PGPass-Panel': panel,
      ...(slot !== null ? { 'X-PGPass-Slot': String(slot) } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : init?.body,
  });

  for (const fn of responseInterceptors) {
    await fn(res);
  }

  if (res.status === 401) throw new SessionExpiredError();
  if (res.status === 403) {
    // Keep the server's own user-facing reason (plan limit reached, feature
    // turned off, review not allowed…) instead of a generic code (AGENTS §3).
    const body: unknown = await res.json().catch(() => null);
    const code =
      body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string'
        ? (body as { code: string }).code
        : undefined;
    throw new PermissionDeniedError(apiErrorMessage(body, "You don't have access to this."), code);
  }
  if (!res.ok) throw new Error(await readApiError(res, "Something went wrong. Please try again."));

  // 204 / empty body
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const apiGet = <T = unknown>(url: string, init?: RequestInit) => request<T>('GET', url, undefined, init);
export const apiPost = <T = unknown>(url: string, body?: unknown, init?: RequestInit) => request<T>('POST', url, body, init);
export const apiPatch = <T = unknown>(url: string, body?: unknown, init?: RequestInit) => request<T>('PATCH', url, body, init);
export const apiPut = <T = unknown>(url: string, body?: unknown, init?: RequestInit) => request<T>('PUT', url, body, init);
export const apiDelete = <T = unknown>(url: string, init?: RequestInit) => request<T>('DELETE', url, undefined, init);
