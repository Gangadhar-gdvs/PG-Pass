'use client';

import { useEffect } from 'react';
import { reportClientError } from '@/lib/client/logger';

/**
 * Last-resort boundary for errors in the ROOT layout. It replaces the whole
 * document, so global CSS/fonts aren't loaded — styles are inline and minimal.
 * Never shows technical detail; the error is reported to the admin log.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    void reportClientError({
      message: error?.message || 'Unhandled root layout error',
      code: 'GLOBAL_ERROR_BOUNDARY',
      route: typeof window !== 'undefined' ? window.location.pathname : undefined,
      details: error?.digest ? { digest: error.digest } : undefined,
      error,
    });
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#EEE8FE',
          color: '#1A1870',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
          padding: 16,
        }}
      >
        <title>Something went wrong · PGPass</title>
        <div
          style={{
            width: '100%',
            maxWidth: 420,
            background: '#FFFFFF',
            borderRadius: 28,
            padding: '32px 24px',
            textAlign: 'center',
            boxShadow: '0 18px 40px -14px rgba(70, 40, 160, 0.35)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>Something went wrong</h1>
          <p style={{ margin: '8px 0 24px', fontSize: 14, color: '#5B5A8A' }}>
            PGPass couldn’t load. Please try again — your data is safe.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: 44,
              padding: '0 24px',
              border: 0,
              borderRadius: 999,
              background: '#7B3FF2',
              color: '#FFFFFF',
              fontSize: 15,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
