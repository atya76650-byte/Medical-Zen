/**
 * Server-only Vercel Blob storage wrapper with private storage, strict MIME/size limits,
 * SVG removal, traversal sanitization, and tenant/branch ownership checks.
 * Never exposes BLOB_READ_WRITE_TOKEN to browser code.
 */

import crypto from 'node:crypto';
import { del, get, put } from '@vercel/blob';
import { canAccessBranch, hasPermission, type AuthMembershipContext } from './authz.ts';

export type UploadPurpose = 'invoice_pdf' | 'medicine_photo' | 'csv_import' | 'branding_logo';
export type BlobAccessLevel = 'private' | 'public';

const ALLOWED_MIME_BY_PURPOSE: Record<UploadPurpose, ReadonlySet<string>> = {
  invoice_pdf: new Set(['application/pdf']),
  medicine_photo: new Set(['image/jpeg', 'image/png', 'image/webp']),
  csv_import: new Set(['text/csv', 'application/vnd.ms-excel', 'text/plain']),
  // SVG intentionally disallowed to prevent active script content in uploaded branding assets
  branding_logo: new Set(['image/png', 'image/jpeg', 'image/webp']),
};

const MAX_BYTES_BY_PURPOSE: Record<UploadPurpose, number> = {
  invoice_pdf: 5 * 1024 * 1024,
  medicine_photo: 6 * 1024 * 1024,
  csv_import: 10 * 1024 * 1024,
  branding_logo: 2 * 1024 * 1024,
};

/**
 * All pharmacy documents (invoice PDFs, CSV imports, medicine photos) are stored privately.
 * Only pharmacy branding logos may be public if explicitly needed; we keep every upload private
 * and serve downloads through authenticated server routes.
 */
export function getAccessLevelForPurpose(purpose: UploadPurpose): BlobAccessLevel {
  void purpose;
  return 'private';
}

export function isBlobConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.BLOB_READ_WRITE_TOKEN?.trim());
}

export function sanitizeUploadFilename(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() || 'file';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'upload';
  return cleaned;
}

export function validateUploadInput(params: {
  purpose: UploadPurpose;
  contentType: string;
  sizeBytes: number;
  filename: string;
}): { valid: boolean; error?: string; normalizedMime?: string; safeFilename?: string } {
  const allowed = ALLOWED_MIME_BY_PURPOSE[params.purpose];
  if (!allowed) return { valid: false, error: 'Unsupported upload purpose.' };

  const normalizedMime = params.contentType.split(';')[0].trim().toLowerCase();
  if (normalizedMime === 'image/svg+xml' || params.filename.toLowerCase().endsWith('.svg')) {
    return { valid: false, error: 'SVG uploads are not allowed for security reasons. Use PNG, JPEG, or WebP.' };
  }
  if (!allowed.has(normalizedMime)) {
    return { valid: false, error: `Unsupported file type "${normalizedMime}" for ${params.purpose}.` };
  }

  const maxBytes = MAX_BYTES_BY_PURPOSE[params.purpose];
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return { valid: false, error: 'Uploaded file cannot be empty.' };
  }
  if (params.sizeBytes > maxBytes) {
    return { valid: false, error: `File exceeds maximum size of ${Math.round(maxBytes / 1024 / 1024)} MB.` };
  }

  return {
    valid: true,
    normalizedMime,
    safeFilename: sanitizeUploadFilename(params.filename),
  };
}

export function buildTenantBlobPath(params: {
  tenantId: string;
  pharmacyId: string;
  purpose: UploadPurpose;
  safeFilename: string;
}): string {
  const id = crypto.randomUUID().slice(0, 12);
  const safeTenant = params.tenantId.replace(/[^A-Za-z0-9_-]/g, '');
  const safePharmacy = params.pharmacyId.replace(/[^A-Za-z0-9_-]/g, '');
  return `tenants/${safeTenant}/pharmacies/${safePharmacy}/${params.purpose}/${id}-${params.safeFilename}`;
}

export function authorizeUploadedFileAccess(
  file: {
    tenantId: string;
    pharmacyId: string;
    branchId: string | null;
    purpose: string;
  },
  ctx: AuthMembershipContext,
  action: 'read' | 'delete'
): { allowed: boolean; reason?: string } {
  if (file.tenantId !== ctx.tenantId || file.pharmacyId !== ctx.pharmacyId) {
    return { allowed: false, reason: 'File does not belong to this pharmacy.' };
  }
  if (action === 'delete') {
    if (!hasPermission(ctx.role, 'uploads.write')) {
      return { allowed: false, reason: 'Your role cannot delete uploaded files.' };
    }
  } else {
    const allowedRead =
      hasPermission(ctx.role, 'uploads.write') ||
      (file.purpose === 'invoice_pdf' && hasPermission(ctx.role, 'sales.read')) ||
      (file.purpose === 'medicine_photo' && hasPermission(ctx.role, 'inventory.read')) ||
      (file.purpose === 'branding_logo' && hasPermission(ctx.role, 'pharmacy.read'));
    if (!allowedRead) {
      return { allowed: false, reason: 'Your role cannot access this file.' };
    }
  }
  // If file is scoped to a branch, verify caller has access to that branch
  if (file.branchId && !canAccessBranch(ctx, file.branchId)) {
    return { allowed: false, reason: 'You do not have access to this branch file.' };
  }
  // Branch-restricted non-owners cannot delete or read pharmacy-wide private CSV imports without owner role
  if (
    ctx.role !== 'owner' &&
    ctx.allowedBranchIds &&
    ctx.allowedBranchIds.length > 0 &&
    !file.branchId &&
    file.purpose === 'csv_import'
  ) {
    return { allowed: false, reason: 'Branch-restricted staff cannot access pharmacy-wide CSV imports.' };
  }
  return { allowed: true };
}

export async function uploadTenantBlob(params: {
  tenantId: string;
  pharmacyId: string;
  purpose: UploadPurpose;
  filename: string;
  contentType: string;
  data: Buffer;
}): Promise<{
  pathname: string;
  url: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  accessLevel: BlobAccessLevel;
}> {
  if (!isBlobConfigured()) {
    throw new Error('STORAGE_NOT_CONFIGURED');
  }
  const validation = validateUploadInput({
    purpose: params.purpose,
    contentType: params.contentType,
    sizeBytes: params.data.byteLength,
    filename: params.filename,
  });
  if (!validation.valid || !validation.normalizedMime || !validation.safeFilename) {
    throw new Error(`INVALID_UPLOAD:${validation.error || 'Invalid file.'}`);
  }

  const pathname = buildTenantBlobPath({
    tenantId: params.tenantId,
    pharmacyId: params.pharmacyId,
    purpose: params.purpose,
    safeFilename: validation.safeFilename,
  });
  const accessLevel = getAccessLevelForPurpose(params.purpose);
  const sha256 = crypto.createHash('sha256').update(params.data).digest('hex');

  const result = await put(pathname, params.data, {
    access: accessLevel,
    contentType: validation.normalizedMime,
    addRandomSuffix: false,
  });

  return {
    pathname: result.pathname,
    url: result.url,
    contentType: validation.normalizedMime,
    sizeBytes: params.data.byteLength,
    sha256,
    accessLevel,
  };
}

export async function getPrivateTenantBlob(pathnameOrUrl: string, accessLevel: BlobAccessLevel = 'private') {
  if (!isBlobConfigured()) {
    throw new Error('STORAGE_NOT_CONFIGURED');
  }
  return get(pathnameOrUrl, { access: accessLevel, useCache: false });
}

export async function deleteTenantBlob(urlOrPathname: string): Promise<void> {
  if (!isBlobConfigured()) {
    throw new Error('STORAGE_NOT_CONFIGURED');
  }
  await del(urlOrPathname);
}
