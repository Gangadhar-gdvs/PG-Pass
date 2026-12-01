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
        tenantId?: string;
        photoType?: PhotoType;
        contentType?: string;
        sizeBytes?: number;
        token?: string;
        pin?: string;
      };

      try {
        body = await req.json();
      } catch {
        throw new AppError(400, 'Invalid JSON body');
      }

      const { photoType, contentType, sizeBytes, token, pin } = body;
      let tenantId = body.tenantId;

      if (!photoType || !Object.values(PHOTO_TYPE).includes(photoType)) {
        throw new AppError(400, 'Invalid photoType');
      }
      if (!contentType || typeof contentType !== 'string') {
        throw new AppError(400, 'Missing contentType');
      }
      if (!sizeBytes || typeof sizeBytes !== 'number' || sizeBytes <= 0) {
        throw new AppError(400, 'Invalid sizeBytes');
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
        // Authenticated owner / staff flow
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

        ownerId = decoded.admin ? (decoded.ownerId || decoded.uid) : (role === 'owner' ? decoded.uid : (decoded.ownerId || ''));
        // Staff need the matching permission (mirrors the movein_photos rule).
        if (role === 'staff' && !(await staffCanHandlePhoto(decoded.uid, photoType))) {
          throw new AppError(403, 'You do not have permission to upload this photo', 'PERMISSION_DENIED');
        }
        uploadedBy = decoded.uid;

        if (!tenantId) {
          throw new AppError(400, 'Missing tenantId');
        }
      } else if (token && pin) {
        // Verified tenant portal flow
        const session = await verifyPortalSession(token, pin);
        ownerId = session.ownerId;
        tenantId = session.tenantId;
        uploadedBy = `tenant:${session.tenantId}`;
      } else {
        throw new AppError(401, 'Authentication or portal verification required');
      }

      const result = await photosService.createUploadIntent({
        ownerId,
        tenantId,
        photoType,
        contentType,
        sizeBytes,
        uploadedBy,
      });

      return NextResponse.json(result);
    },
    { tier: 'standard' }
  )
);
