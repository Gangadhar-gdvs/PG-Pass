import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { AppError } from './withErrorHandler';
import crypto from 'crypto';

/** The public placeholder default must never authorize anything in production. */
export function cronSecretUsable(): boolean {
  return !(process.env.NODE_ENV === 'production' && env.CRON_SECRET === 'dev-cron-secret');
}

/** Timing-safe `Authorization: Bearer <CRON_SECRET>` check. */
export function isValidCronAuth(authHeader: string | null): boolean {
  if (!authHeader || !cronSecretUsable()) return false;
  const a = Buffer.from(authHeader);
  const b = Buffer.from(`Bearer ${env.CRON_SECRET}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function withCronAuth(
  handler: (req: NextRequest) => Promise<Response | NextResponse>
) {
  return async (req: NextRequest) => {
    const authHeader = req.headers.get('authorization');

    if (!authHeader) {
      throw new AppError(401, 'Missing Authorization header');
    }
    if (!cronSecretUsable()) {
      throw new AppError(503, 'CRON_SECRET is not configured for production');
    }
    if (!isValidCronAuth(authHeader)) {
      throw new AppError(403, 'Invalid CRON_SECRET');
    }

    return handler(req);
  };
}
