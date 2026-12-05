'use client';

import { readApiError } from '../utils';
import { compressImage } from './imageCompress';

/**
 * PUT a blob to a presigned direct-to-storage URL (Backblaze B2 / S3), turning
 * both failure modes into a clear, ACCURATE message:
 *  - The browser `fetch` to storage throws a TypeError ("Failed to fetch") when
 *    the storage endpoint blocks the request (CORS not configured) or is
 *    unreachable. Without this, that TypeError bubbles up to `errorMessage()`,
 *    which reports the misleading "Couldn't reach PGPass. Check your internet" —
 *    even though the APP is fine and only the storage upload was blocked.
 *  - A non-ok response (403/4xx/5xx from storage) reports the HTTP status.
 * We re-throw a plain Error (not a TypeError) so the message survives
 * `errorMessage()` instead of being rewritten to the generic network text.
 */
export async function putToStorage(uploadUrl: string, blob: Blob): Promise<void> {
  let res: Response;
  try {
    res = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': blob.type },
      body: blob,
    });
  } catch {
    throw new Error(
      "Upload to secure storage was blocked. This is usually a storage (CORS) setup issue, not your internet — please try again, and if it keeps happening, contact support."
    );
  }
  if (!res.ok) {
    throw new Error(
      `Upload to secure storage failed (status ${res.status}). Please try again or contact support.`
    );
  }
}

export interface UploadPhotoOptions {
  file: File;
  photoType: 'move_in' | 'move_out' | 'payment_proof' | 'id_proof' | 'agreement';
  tenantId?: string;
  rentRecordId?: string;
  portalAuth?: {
    token: string;
    pin: string;
  };
  onProgress?: (percent: number) => void;
}

export interface UploadResult {
  photoId: string;
  objectKey: string;
}

/**
 * Uploads a photo directly to Backblaze B2 private bucket:
 * 1. Strips EXIF & compresses client-side to WebP (~100-150KB).
 * 2. Gets presigned PUT URL from /api/uploads/intent.
 * 3. PUTs binary directly to B2 (zero proxy bandwidth).
 * 4. Verifies magic bytes & creates metadata via /api/uploads/confirm.
 */
export async function uploadPhotoToB2(
  options: UploadPhotoOptions
): Promise<UploadResult> {
  const { file, photoType, tenantId, rentRecordId, portalAuth, onProgress } =
    options;

  onProgress?.(15);

  // 1. Client-side compression
  const compressed = await compressImage(file, 1600, 1600);
  onProgress?.(35);

  // 2. Request presigned PUT URL
  const intentPayload: Record<string, unknown> = {
    photoType,
    contentType: compressed.blob.type,
    sizeBytes: compressed.sizeBytes,
  };
  if (tenantId) intentPayload.tenantId = tenantId;
  if (portalAuth) {
    intentPayload.token = portalAuth.token;
    intentPayload.pin = portalAuth.pin;
  }

  const intentRes = await fetch('/api/uploads/intent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(intentPayload),
  });

  if (!intentRes.ok) {
    throw new Error(await readApiError(intentRes, 'Failed to initialize upload'));
  }

  const { uploadUrl, objectKey } = await intentRes.json();
  onProgress?.(60);

  // 3. Direct client PUT to B2 (clear, accurate error on CORS/network block)
  await putToStorage(uploadUrl, compressed.blob);
  onProgress?.(85);

  // 4. Confirm upload
  const confirmPayload: Record<string, unknown> = {
    objectKey,
    photoType,
    rentRecordId,
  };
  if (portalAuth) {
    confirmPayload.token = portalAuth.token;
    confirmPayload.pin = portalAuth.pin;
  }

  const confirmRes = await fetch('/api/uploads/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(confirmPayload),
  });

  if (!confirmRes.ok) {
    throw new Error(await readApiError(confirmRes, 'Failed to finalize uploaded photo'));
  }

  const { photo } = await confirmRes.json();
  onProgress?.(100);

  return {
    photoId: photo.id,
    objectKey: photo.objectKey,
  };
}

export interface UploadPropertyPhotoOptions {
  file: File;
  category: string;
  caption?: string;
  sharingType?: string;
  propertyId?: string;
  onProgress?: (percent: number) => void;
}

/**
 * Uploads a PUBLIC PG gallery photo to B2:
 * 1. Compress client-side to WebP.
 * 2. Presigned PUT URL from POST /api/properties/photos.
 * 3. PUT binary directly to B2 (pending buffer).
 * 4. Confirm + publish (public-read) via PUT /api/properties/photos.
 */
export async function uploadPropertyPhoto(
  options: UploadPropertyPhotoOptions
): Promise<{ photoId: string; publicUrl: string }> {
  const { file, category, caption, sharingType, propertyId, onProgress } = options;

  onProgress?.(15);
  const compressed = await compressImage(file, 1600, 1600);
  onProgress?.(35);

  const intentRes = await fetch('/api/properties/photos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      propertyId,
      contentType: compressed.blob.type,
      sizeBytes: compressed.sizeBytes,
    }),
  });
  if (!intentRes.ok) {
    throw new Error(await readApiError(intentRes, 'Failed to initialize upload'));
  }
  const { uploadUrl, objectKey } = await intentRes.json();
  onProgress?.(60);

  await putToStorage(uploadUrl, compressed.blob);
  onProgress?.(85);

  const confirmRes = await fetch('/api/properties/photos', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ propertyId, objectKey, category, caption, sharingType }),
  });
  if (!confirmRes.ok) {
    throw new Error(await readApiError(confirmRes, 'Failed to publish photo'));
  }
  const { photo } = await confirmRes.json();
  onProgress?.(100);
  return { photoId: photo.id, publicUrl: photo.publicUrl };
}

/**
 * Fetches short-lived presigned GET URL to view private photos securely.
 */
export async function getPhotoViewUrl(
  photoId: string,
  portalAuth?: { token: string; pin: string }
): Promise<string> {
  // Pass credentials travel in headers, never in the URL.
  const res = await fetch(`/api/photos/${encodeURIComponent(photoId)}/url`, {
    headers: portalAuth
      ? { 'X-PGPass-Pass-Token': portalAuth.token, 'X-PGPass-Pass-Pin': portalAuth.pin }
      : undefined,
  });
  if (!res.ok) {
    throw new Error(await readApiError(res, 'Could not load photo URL'));
  }
  const data = await res.json();
  return data.presignedUrl;
}
