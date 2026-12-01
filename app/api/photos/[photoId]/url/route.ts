import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { adminAuth } from '@/lib/server/firebase-admin';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import { photosService } from '@/lib/server/services/photos.service';
import { PANEL_SLOT_QUERY_PARAM, parseAuthPanel } from '@/lib/constants/limits';
import {
  resolvePanelOrder,
  resolveRequestedSlot,
  pickSessionCookie,
} from '@/lib/server/auth/panelCookies';
import { assertExpectedUid } from '@/lib/server/api/withAuth';

export const GET = withErrorHandler(
  async (
    req: NextRequest,
    ctx: { params: Promise<{ photoId: string }> }
  ) => {
    const { photoId } = await ctx.params;
    if (!photoId) {
      throw new AppError(400, 'Missing photoId');
    }

    let callerUid: string;
    let callerRole: string;
    let callerOwnerId: string | undefined;

    const headerPanel = req.headers.get('x-pgpass-panel');
    const referer = req.headers.get('referer');
    const panelOrder = resolvePanelOrder({
      headerPanel,
      referer,
    });
    const requestedSlot = resolveRequestedSlot({
      headerSlot: req.headers.get('x-pgpass-slot'),
      querySlot: req.nextUrl.searchParams.get(PANEL_SLOT_QUERY_PARAM),
      referer,
    });
    const sessionCookie = pickSessionCookie(req.cookies, panelOrder, {
      requestedSlot,
      strictSlotOnPanel:
        requestedSlot !== null ? parseAuthPanel(headerPanel) ?? panelOrder[0] : null,
    })?.sessionCookie;

    // An explicit pass token + PIN (resident pass portal) wins over any panel
    // session cookie that happens to exist in this browser.
    const portalQuery = new URL(req.url).searchParams;
    const viaPortal = !!(portalQuery.get('token') && portalQuery.get('pin'));
    if (sessionCookie && !viaPortal) {
      let decoded;
      try {
        decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
      } catch {
        throw new AppError(401, 'Invalid session');
      }

      if (decoded.suspended) throw new AppError(403, 'Account suspended');
      assertExpectedUid(req, decoded.uid);
      callerUid = decoded.uid;
      callerRole = decoded.role || (decoded.admin ? 'admin' : 'owner');
      callerOwnerId = decoded.admin ? undefined : (callerRole === 'owner' ? decoded.uid : decoded.ownerId);
    } else {
      const url = new URL(req.url);
      const token = url.searchParams.get('token');
      const pin = url.searchParams.get('pin');

      if (!token || !pin) {
        throw new AppError(401, 'Authentication or portal verification required');
      }

      const session = await verifyPortalSession(token, pin);
      callerUid = session.tenantId;
      callerRole = 'tenant';
      callerOwnerId = session.ownerId;
    }

    const result = await photosService.getPhotoPresignedUrl({
      photoId,
      callerUid,
      callerRole,
      callerOwnerId,
    });

    const response = NextResponse.json(result);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
);
