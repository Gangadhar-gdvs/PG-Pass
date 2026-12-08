import 'server-only';
import { adminDb } from '../firebase-admin';
import { storageProvider } from '../storage/provider';
import { env } from '@/lib/env';
import { AppError } from '../api/withErrorHandler';
import { staffCanHandlePhoto, adminHasPermission } from '../auth/entitlements';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { PHOTO_MAX_BYTES, UPLOAD_URL_TTL_SECONDS, PHOTO_URL_TTL_SECONDS } from '@/lib/constants/limits';
import {
  STORAGE_PREFIX,
  ALLOWED_MIME_TYPES,
  AllowedMimeType,
  PROPERTY_PHOTO_CATEGORIES,
  PropertyPhotoCategory,
} from '@/lib/constants/storage';
import { PhotoType } from '@/lib/constants/status';
import { PROPERTY_PHOTO_MAX } from '@/lib/constants/limits';
import { PropertyPhoto } from '@/types';
import { tsToDate, tsToMillis } from '@/lib/utils';
import { Timestamp } from 'firebase-admin/firestore';
import crypto from 'crypto';

export interface CreateUploadIntentParams {
  ownerId: string;
  tenantId: string;
  photoType: PhotoType;
  contentType: string;
  sizeBytes: number;
  uploadedBy: string;
}

export interface ConfirmUploadParams {
  ownerId: string;
  objectKey: string;
  photoType: PhotoType;
  rentRecordId?: string;
  uploadedBy: string;
}

export interface GetPhotoPresignedUrlParams {
  photoId: string;
  callerUid: string;
  callerRole: string;
  callerOwnerId?: string;
}

/**
 * Photos that count toward the plan's `maxPhotos`: the owner's own evidence
 * (move-in/out, ID proof, agreement). Residents' payment-proof screenshots are
 * excluded — otherwise a full quota would stop residents proving a payment.
 * Two equality counts (no composite index needed).
 */
async function planPhotoCount(ownerId: string): Promise<number> {
  const col = adminDb.collection('movein_photos').where('ownerId', '==', ownerId);
  const [all, proofs, released] = await Promise.all([
    col.count().get(),
    col.where('photoType', '==', 'payment_proof').count().get(),
    // Photos the owner removed (soft delete) no longer use the quota.
    col.where('quotaReleased', '==', true).count().get(),
  ]);
  return Math.max(0, all.data().count - proofs.data().count - released.data().count);
}

async function assertPhotoQuota(ownerId: string, maxPhotos: number): Promise<void> {
  if ((await planPhotoCount(ownerId)) >= maxPhotos) {
    throw new AppError(
      403,
      `Photo storage quota reached (${maxPhotos} photos). Please upgrade your subscription.`
    );
  }
}

export class PhotosService {
  /**
   * Mints an S3 presigned PUT URL for client upload to Backblaze B2 (pending/ prefix).
   */
  async createUploadIntent(params: CreateUploadIntentParams) {
    const { ownerId, tenantId, contentType, sizeBytes, photoType } = params;

    // 1. Verify content type
    if (!ALLOWED_MIME_TYPES.includes(contentType as AllowedMimeType)) {
      throw new AppError(
        400,
        `Invalid image format: ${contentType}. Allowed: image/webp, image/jpeg`
      );
    }

    // 2. Verify file size cap (5 MB)
    if (sizeBytes > PHOTO_MAX_BYTES) {
      throw new AppError(
        400,
        `File size exceeds maximum allowed limit of ${PHOTO_MAX_BYTES / (1024 * 1024)} MB`
      );
    }

    // 3+4. Tenant, owner, and photo count are independent reads → run in parallel.
    const [tenantDoc, ownerDoc] = await Promise.all([
      adminDb.collection('tenants').doc(tenantId).get(),
      adminDb.collection('owners').doc(ownerId).get(),
    ]);

    if (!tenantDoc.exists) {
      throw new AppError(404, 'Tenant record not found');
    }
    const tenantData = tenantDoc.data()!;
    if (tenantData.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized tenant access');
    }
    if (tenantData.deletedAt) {
      throw new AppError(400, 'Cannot upload photos for a deleted tenant');
    }

    if (photoType !== 'payment_proof') {
      const maxPhotos = ownerDoc.data()?.maxPhotos ?? 40; // Default Free tier: 40 photos
      await assertPhotoQuota(ownerId, maxPhotos);
    }

    // 5. Generate secure objectKey under pending/
    const uuid = crypto.randomUUID();
    const ext = contentType === 'image/webp' ? 'webp' : 'jpg';
    const objectKey = `${STORAGE_PREFIX.PENDING}${ownerId}/${tenantId}/${uuid}.${ext}`;

    const bucket = env.B2_BUCKET;
    const uploadUrl = await storageProvider.mintPresignedPut(
      bucket,
      objectKey,
      contentType,
      UPLOAD_URL_TTL_SECONDS
    );

    return {
      uploadUrl,
      objectKey,
      expiresSeconds: UPLOAD_URL_TTL_SECONDS,
    };
  }

  /**
   * Confirms upload: verifies magic bytes + SHA-256, moves from pending/ to final prefix,
   * and creates the movein_photos metadata document.
   */
  async confirmUpload(params: ConfirmUploadParams) {
    const { ownerId, objectKey, photoType, rentRecordId, uploadedBy } = params;

    // 1. Verify objectKey ownership pattern: pending/{ownerId}/{tenantId}/{uuid}.{ext}
    // — strictly (no `..`, extra segments or odd characters), mirroring the
    // avatar flow, so a crafted key can't point outside this owner's prefix.
    const expectedPrefix = `${STORAGE_PREFIX.PENDING}${ownerId}/`;
    if (!objectKey.startsWith(expectedPrefix)) {
      throw new AppError(403, 'Invalid or unauthorized object key');
    }
    const rest = objectKey.slice(expectedPrefix.length);
    if (!/^[A-Za-z0-9_-]{1,128}\/[0-9a-f-]{36}\.(webp|jpg)$/.test(rest)) {
      throw new AppError(400, 'Malformed object key structure');
    }

    const segments = objectKey.split('/');
    const tenantId = segments[2];

    // Re-check the plan quota at confirm: intents can be minted in parallel
    // while the count is still below the limit.
    if (photoType !== 'payment_proof') {
      const ownerSnap = await adminDb.collection('owners').doc(ownerId).get();
      await assertPhotoQuota(ownerId, ownerSnap.data()?.maxPhotos ?? 40);
    }

    const bucket = env.B2_BUCKET;

    // 2. HeadObject check on B2
    let head;
    try {
      head = await storageProvider.headObject(bucket, objectKey);
    } catch {
      throw new AppError(404, 'Uploaded file not found in storage buffer');
    }

    if (head.contentLength > PHOTO_MAX_BYTES) {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(400, 'File exceeds maximum allowed size');
    }

    // 3. Stream object: verify magic bytes and compute SHA-256
    let streamResult;
    try {
      streamResult = await storageProvider.streamAndVerify(bucket, objectKey);
    } catch {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(500, 'Failed to inspect uploaded file');
    }

    if (!streamResult.magicValid) {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(
        422,
        'File failed integrity check: invalid magic bytes. Only valid WebP or JPEG images are accepted.'
      );
    }

    // 4. Move from pending/ to target prefix
    let targetPrefix: string;
    if (photoType === 'move_out') {
      targetPrefix = STORAGE_PREFIX.MOVEOUT;
    } else if (photoType === 'payment_proof') {
      targetPrefix = STORAGE_PREFIX.PAYMENT_PROOF;
    } else if (photoType === 'id_proof') {
      targetPrefix = STORAGE_PREFIX.ID_PROOF;
    } else if (photoType === 'agreement') {
      targetPrefix = STORAGE_PREFIX.AGREEMENT;
    } else {
      targetPrefix = STORAGE_PREFIX.MOVEIN;
    }

    const destKey = objectKey.replace(STORAGE_PREFIX.PENDING, targetPrefix);

    try {
      await storageProvider.copyObject(bucket, objectKey, destKey);
      await storageProvider.deleteObject(bucket, objectKey);
    } catch {
      throw new AppError(500, 'Failed to finalize storage object placement');
    }

    // 5. Create movein_photos metadata document
    const photoDocRef = adminDb.collection('movein_photos').doc();
    const photoDoc = {
      id: photoDocRef.id,
      ownerId,
      propertyId: ownerId, // primary property; threaded per-property in a later phase
      tenantId,
      rentRecordId: rentRecordId || null,
      photoType,
      storageProvider: 'b2',
      objectKey: destKey,
      contentType: streamResult.contentType || head.contentType || 'image/webp',
      sizeBytes: streamResult.contentLength,
      sha256: streamResult.sha256,
      uploadedBy,
      createdAt: Timestamp.now(),
    };

    await photoDocRef.set(photoDoc);

    return photoDoc;
  }

  /**
   * Lists a tenant's photo metadata (not the bytes) for the owner gallery.
   * Owner-scoped: the caller's ownerId must match the photo's ownerId.
   */
  async listTenantPhotos(ownerId: string, tenantId: string, limitCount = 50) {
    const snap = await adminDb
      .collection('movein_photos')
      .where('ownerId', '==', ownerId)
      .where('tenantId', '==', tenantId)
      .orderBy('createdAt', 'desc')
      .limit(Math.min(limitCount, 100))
      .get();

    return snap.docs.filter((d) => !d.data().deletedAt).map((d) => {
      const data = d.data();
      return {
        id: d.id,
        photoType: data.photoType,
        rentRecordId: data.rentRecordId || null,
        createdAt: data.createdAt || null,
      };
    });
  }

  /**
   * Mints short-lived presigned GET URL for viewing private photos.
   */
  async getPhotoPresignedUrl(params: GetPhotoPresignedUrlParams) {
    const { photoId, callerUid, callerRole, callerOwnerId } = params;

    const photoDoc = await adminDb.collection('movein_photos').doc(photoId).get();
    if (!photoDoc.exists) {
      throw new AppError(404, 'Photo record not found');
    }

    const photo = photoDoc.data()!;
    // A soft-deleted photo is kept as evidence; only an admin may still open it.
    if (photo.deletedAt && callerRole !== 'admin') {
      throw new AppError(404, 'Photo record not found');
    }

    // Authorization check
    if (callerRole === 'admin') {
      // An admin claim alone isn't enough to open a resident's ID proof /
      // evidence: the admin must be active and hold pg.manage (super passes).
      if (!(await adminHasPermission(callerUid, ADMIN_PERMISSIONS.PG_MANAGE))) {
        throw new AppError(403, 'You do not have permission to view resident photos', 'PERMISSION_DENIED');
      }
      // Audit log mandatory for admin viewing user evidence
      await adminDb.collection('audit_logs').add({
        actorUid: callerUid,
        actorRole: 'admin',
        action: 'view_evidence_photo',
        targetType: 'photo',
        targetId: photoId,
        ownerId: photo.ownerId,
        tenantId: photo.tenantId,
        createdAt: Timestamp.now(),
      });
    } else if (callerRole === 'owner') {
      if (photo.ownerId !== callerUid) {
        throw new AppError(403, 'Unauthorized photo access');
      }
    } else if (callerRole === 'staff') {
      if (photo.ownerId !== callerOwnerId) {
        throw new AppError(403, 'Unauthorized photo access');
      }
      if (!(await staffCanHandlePhoto(callerUid, photo.photoType))) {
        throw new AppError(403, 'You do not have permission to view this photo', 'PERMISSION_DENIED');
      }
    } else if (callerRole === 'tenant') {
      if (photo.tenantId !== callerUid) {
        throw new AppError(403, 'Unauthorized photo access');
      }
    } else {
      throw new AppError(403, 'Forbidden');
    }

    const bucket = env.B2_BUCKET;
    const presignedUrl = await storageProvider.mintPresignedGet(
      bucket,
      photo.objectKey,
      PHOTO_URL_TTL_SECONDS
    );

    return {
      presignedUrl,
      photo: {
        id: photoDoc.id,
        photoType: photo.photoType,
        contentType: photo.contentType,
        sizeBytes: photo.sizeBytes,
        sha256: photo.sha256,
        createdAt: photo.createdAt?.toDate()?.toISOString(),
      },
    };
  }

  /**
   * SOFT-deletes a resident photo (evidence: move-in/out, ID proof, agreement,
   * payment proof). The record and file are kept — they can settle a deposit or
   * payment dispute — and only disappear from lists and owner/resident viewing.
   * Permanent removal happens solely through the resident-record retention purge
   * (`purgeTenantPhotos`, 365 days after the resident was deleted). It no
   * longer counts toward the plan's photo quota (`quotaReleased`).
   */
  async deletePhoto(photoId: string, ownerId: string, deletedBy: string = ownerId) {
    const photoDocRef = adminDb.collection('movein_photos').doc(photoId);
    const photoDoc = await photoDocRef.get();
    if (!photoDoc.exists || photoDoc.data()?.deletedAt) {
      throw new AppError(404, 'Photo not found');
    }
    if (photoDoc.data()!.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized');
    }
    const now = Timestamp.now();
    // Kept as evidence, but it stops counting toward the plan's photo quota
    // (payment proofs never counted, so only owner evidence is released).
    const releasesQuota = photoDoc.data()!.photoType !== 'payment_proof';
    await photoDocRef.update({ deletedAt: now, deletedBy, updatedAt: now, ...(releasesQuota ? { quotaReleased: true } : {}) });
    return { success: true };
  }

  /**
   * Retention (decision 5 Dec 2026): when a resident's record is permanently
   * removed (365 days after the owner deleted it), their private photos go with
   * it — move-in/out evidence, ID proof, payment screenshots, issue photos.
   * The stored FILE is deleted first, then its record, so a storage failure
   * leaves the record in place to retry next night (never an untracked file).
   */
  async purgeTenantPhotos(tenantId: string): Promise<{ deleted: number; remaining: number }> {
    const snap = await adminDb.collection('movein_photos').where('tenantId', '==', tenantId).limit(500).get();
    let deleted = 0;
    let remaining = 0;
    for (const d of snap.docs) {
      const key = d.data().objectKey as string | undefined;
      try {
        if (key) await storageProvider.deleteObject(env.B2_BUCKET, key);
        await d.ref.delete();
        deleted++;
      } catch {
        remaining++;
      }
    }
    return { deleted, remaining };
  }

  // ---------------- PG GALLERY PHOTOS (PUBLIC) ----------------
  // Separate from tenant evidence photos: these are public-read, categorized,
  // and surfaced to prospective residents in discovery.

  /** Verify a property belongs to the owner (primary property id == ownerId). */
  private async assertPropertyOwned(ownerId: string, propertyId: string) {
    if (propertyId === ownerId) return; // primary property is always owned
    const propDoc = await adminDb.collection('properties').doc(propertyId).get();
    if (!propDoc.exists || propDoc.data()?.ownerId !== ownerId) {
      throw new AppError(403, 'Unauthorized property access');
    }
  }

  /** Presigned PUT for a PG gallery photo (pending/ buffer, like tenant photos). */
  async createPropertyUploadIntent(params: {
    ownerId: string;
    propertyId: string;
    contentType: string;
    sizeBytes: number;
  }) {
    const { ownerId, propertyId, contentType, sizeBytes } = params;

    if (!ALLOWED_MIME_TYPES.includes(contentType as AllowedMimeType)) {
      throw new AppError(400, `Invalid image format: ${contentType}. Allowed: image/webp, image/jpeg`);
    }
    if (sizeBytes > PHOTO_MAX_BYTES) {
      throw new AppError(400, `File size exceeds ${PHOTO_MAX_BYTES / (1024 * 1024)} MB`);
    }

    const gallery = adminDb.collection('property_photos').where('propertyId', '==', propertyId);
    const [, countSnap, removedSnap] = await Promise.all([
      this.assertPropertyOwned(ownerId, propertyId),
      gallery.count().get(),
      gallery.where('removed', '==', true).count().get(), // removed photos don't use the limit
    ]);
    if (countSnap.data().count - removedSnap.data().count >= PROPERTY_PHOTO_MAX) {
      throw new AppError(403, `Gallery photo limit reached (${PROPERTY_PHOTO_MAX} per property).`);
    }

    const uuid = crypto.randomUUID();
    const ext = contentType === 'image/webp' ? 'webp' : 'jpg';
    const objectKey = `${STORAGE_PREFIX.PENDING}${ownerId}/property/${propertyId}/${uuid}.${ext}`;

    const uploadUrl = await storageProvider.mintPresignedPut(
      env.B2_BUCKET,
      objectKey,
      contentType,
      UPLOAD_URL_TTL_SECONDS
    );
    return { uploadUrl, objectKey, expiresSeconds: UPLOAD_URL_TTL_SECONDS };
  }

  /** Verify + publish a PG gallery photo as a public-read object, store metadata. */
  async confirmPropertyUpload(params: {
    ownerId: string;
    propertyId: string;
    objectKey: string;
    category: string;
    caption?: string;
    sharingType?: string;
    uploadedBy: string;
  }) {
    const { ownerId, propertyId, objectKey, caption, sharingType, uploadedBy } = params;

    const category = (PROPERTY_PHOTO_CATEGORIES as readonly string[]).includes(params.category)
      ? (params.category as PropertyPhotoCategory)
      : 'other';

    // Object key must belong to this owner's pending property buffer.
    const expectedPrefix = `${STORAGE_PREFIX.PENDING}${ownerId}/property/${propertyId}/`;
    if (!objectKey.startsWith(expectedPrefix)) {
      throw new AppError(403, 'Invalid or unauthorized object key');
    }
    await this.assertPropertyOwned(ownerId, propertyId);

    const bucket = env.B2_BUCKET;

    let head;
    try {
      head = await storageProvider.headObject(bucket, objectKey);
    } catch {
      throw new AppError(404, 'Uploaded file not found in storage buffer');
    }
    if (head.contentLength > PHOTO_MAX_BYTES) {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(400, 'File exceeds maximum allowed size');
    }

    const streamResult = await storageProvider.streamAndVerify(bucket, objectKey).catch(() => null);
    if (!streamResult) {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(500, 'Failed to inspect uploaded file');
    }
    if (!streamResult.magicValid) {
      await storageProvider.deleteObject(bucket, objectKey).catch(() => {});
      throw new AppError(422, 'File failed integrity check. Only valid WebP or JPEG images are accepted.');
    }

    const contentType = streamResult.contentType || head.contentType || 'image/webp';
    const destKey = objectKey.replace(STORAGE_PREFIX.PENDING, STORAGE_PREFIX.PROPERTY);

    try {
      await storageProvider.copyObjectPublic(bucket, objectKey, destKey, contentType);
      await storageProvider.deleteObject(bucket, objectKey);
    } catch {
      throw new AppError(500, 'Failed to publish gallery photo');
    }

    const publicUrl = storageProvider.publicObjectUrl(bucket, destKey);
    const docRef = adminDb.collection('property_photos').doc();
    const photoDoc = {
      id: docRef.id,
      ownerId,
      propertyId,
      category,
      caption: (caption || '').trim().slice(0, 120) || null,
      // Only accept known sharing values into the public doc.
      sharingType: ['1', '2', '3', '4', '5', '6'].includes(sharingType || '') ? sharingType : null,
      objectKey: destKey,
      publicUrl,
      contentType,
      sizeBytes: streamResult.contentLength,
      uploadedBy,
      createdAt: Timestamp.now(),
    };
    await docRef.set(photoDoc);

    // Denormalize a cover photo onto the property doc the FIRST time, so public
    // PG search can show a thumbnail without an N+1 per-listing photo query.
    const propRef = adminDb.collection('properties').doc(propertyId);
    const propSnap = await propRef.get();
    if (propSnap.exists && !propSnap.data()?.coverPhotoUrl) {
      await propRef.set({ coverPhotoUrl: publicUrl }, { merge: true }).catch(() => {});
    }

    return photoDoc;
  }

  /** Public list of a property's gallery photos (no auth needed). */
  async listPropertyPhotos(propertyId: string, limitCount = PROPERTY_PHOTO_MAX) {
    const snap = await adminDb
      .collection('property_photos')
      .where('propertyId', '==', propertyId)
      .limit(Math.min(limitCount, 100))
      .get();
    const photos = snap.docs.filter((d) => d.data().removed !== true).map((d) => d.data() as PropertyPhoto);
    // Sort newest-first in memory to avoid needing a composite index.
    photos.sort((a, b) => tsToMillis(b.createdAt) - tsToMillis(a.createdAt));
    return photos.map((p) => ({
      id: p.id,
      category: p.category,
      caption: p.caption || null,
      sharingType: p.sharingType || null,
      publicUrl: p.publicUrl,
      createdAt: tsToDate(p.createdAt)?.toISOString() || null,
    }));
  }

  /**
   * Owner removes a gallery photo — SOFT delete (`removed` + `deletedAt`): it
   * leaves the public page, search and the gallery limit, but the record and
   * file are kept (history; nothing is hard-deleted). If a photo must be taken
   * off the internet entirely (privacy request), support removes the file by
   * hand — see docs/runbook.md §5.
   */
  async deletePropertyPhoto(photoId: string, ownerId: string) {
    const ref = adminDb.collection('property_photos').doc(photoId);
    const doc = await ref.get();
    if (!doc.exists || doc.data()?.removed === true) throw new AppError(404, 'Photo not found');
    const data = doc.data()!;
    if (data.ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
    const now = Timestamp.now();
    await ref.update({ removed: true, deletedAt: now, deletedBy: ownerId, updatedAt: now });

    // If this was the denormalized cover photo, repoint it to any remaining
    // photo (or clear it) so public search never shows a dead thumbnail.
    const propRef = adminDb.collection('properties').doc(data.propertyId);
    const propSnap = await propRef.get();
    if (propSnap.exists && propSnap.data()?.coverPhotoUrl === data.publicUrl) {
      const remaining = await adminDb
        .collection('property_photos')
        .where('propertyId', '==', data.propertyId)
        .limit(PROPERTY_PHOTO_MAX + 10)
        .get();
      const next = remaining.docs.find((d) => d.id !== photoId && d.data().removed !== true);
      const nextCover = next ? next.data().publicUrl : null;
      await propRef.set({ coverPhotoUrl: nextCover }, { merge: true }).catch(() => {});
    }
    return { success: true };
  }
}

export const photosService = new PhotosService();
