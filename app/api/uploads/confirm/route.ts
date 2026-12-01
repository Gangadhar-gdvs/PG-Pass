import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { adminAuth } from '@/lib/server/firebase-admin';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import { photosService } from '@/lib/server/services/photos.service';
import { staffCanHandlePhoto } from '@/lib/server/auth/entitlements';
import { PhotoType, PHOTO_TYPE } from '@/lib/constants/status';
import { PANEL_SLOT_QUERY_PARAM, parseAuthPanel } from '@/lib/constants/limits';
import {
  resolvePanelOrder,
  resolveRequestedSlot,
  pickSessionCookie,
} from '@/lib/server/auth/panelCookies';
import { assertExpectedUid } from '@/lib/server/api/withAuth';

export const POST = withErrorHandler(
  withRateLimit(
    async (req: NextRequest) => {
      let body: {
        objectKey?: string;
        photoType?: PhotoType;
        rentRecordId?: string;
        token?: string;
        pin?: string;
      };

      try {
        body = await req.json();
      } catch {
        throw new AppError(400, 'Invalid JSON body');
      }

      const { objectKey, photoType, rentRecordId, token, pin } = body;

      if (!objectKey || typeof objectKey !== 'string') {
        throw new AppError(400, 'Missing objectKey');
      }
      if (!photoType || !Object.values(PHOTO_TYPE).includes(photoType)) {
        throw new AppError(400, 'Invalid photoType');
      }

      let ownerId: string;
      let uploadedBy: string;

      const headerPanel = req.headers.get('x-pgpass-panel');
      const referer = req.headers.get('referer');
      const panelOrder = resolvePanelOrder({
        roles: ['owner', 'staff', 'admin'],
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
      // session cookie that happens to exist in this browser (front-desk device,
      // or a resident also signed into the resident app).
      if (sessionCookie && !(token && pin)) {
        let decoded;
        try {
          decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
        } catch {
          throw new AppError(401, 'Invalid session');
        }

        if (decoded.suspended) throw new AppError(403, 'Account suspended');
        assertExpectedUid(req, decoded.uid);
        const role = decoded.role || (decoded.admin ? 'admin' : 'owner');
        if (!['owner', 'staff', 'admin'].includes(role)) {
          throw new AppError(403, 'Unauthorized role');
        }

        ownerId = decoded.admin
          ? decoded.ownerId || decoded.uid
          : role === 'owner'
          ? decoded.uid
          : decoded.ownerId || '';
        uploadedBy = decoded.uid;
        // Staff need the matching permission (mirrors the movein_photos rule).
        if (role === 'staff' && !(await staffCanHandlePhoto(decoded.uid, photoType))) {
          throw new AppError(403, 'You do not have permission to upload this photo', 'PERMISSION_DENIED');
        }
      } else if (token && pin) {
        const session = await verifyPortalSession(token, pin);
        ownerId = session.ownerId;
        uploadedBy = `tenant:${session.tenantId}`;
      } else {
        throw new AppError(401, 'Authentication or portal verification required');
      }

      const result = await photosService.confirmUpload({
        ownerId,
        objectKey,
        photoType,
        rentRecordId,
        uploadedBy,
      });

      return NextResponse.json({
        success: true,
        photo: result,
      });
    },
    { tier: 'standard' }
  )
);
