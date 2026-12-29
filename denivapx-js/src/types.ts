export type ImageCacheMode = "immutable" | "revalidate";
export type ImageVariantName = "thumb" | "medium" | "large";

export interface DenivapxOptions {
  /** Organization API key. Falls back to `process.env.DENIVAPX_TOKEN` when omitted. */
  token?: string;
  /** Denivapx API base URL. Falls back to `process.env.DENIVAPX_BASE_URL` when omitted. */
  baseUrl?: string;
  /** Optional CDN delivery base URL. Falls back to `DENIVAPX_CDN_BASE_URL` / `DVX_CDN_BASE_URL`. */
  cdnBaseUrl?: string;
  timeoutMs?: number;
}

export interface ImageVariant {
  name: ImageVariantName | string;
  objectKey?: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: string;
  url: string;
  cdnUrl?: string | null;
  originUrl?: string | null;
}

export interface Image {
  id: string;
  objectKey?: string | null;
  filename: string;
  title: string | null;
  description: string | null;
  contentType: string;
  sizeBytes: number;
  originalSizeBytes?: number | null;
  savingsPct?: number;
  width?: number | null;
  height?: number | null;
  exifStripped?: boolean;
  etag?: string | null;
  version?: string | null;
  cacheMode?: ImageCacheMode;
  cacheControl?: string | null;
  variants?: ImageVariant[];
  url: string;
  cdnUrl?: string | null;
  originUrl?: string | null;
  createdAt: string;
}

export interface BulkDeleteResult {
  deletedIds: string[];
  notFoundIds: string[];
  deletedCount: number;
}

export interface ImageUploadInput {
  file: Blob | ArrayBuffer | Uint8Array;
  filename: string;
  contentType?: string;
  title?: string;
  description?: string;
  cacheMode?: ImageCacheMode;
}

export interface ImageUpdateInput {
  /** Optional replacement image bytes/Blob. Automatically converted to .webp by default and cache-busted. */
  file?: Blob | ArrayBuffer | Uint8Array;
  /** Optional updated filename (required if replacing file with raw bytes). */
  filename?: string;
  contentType?: string;
  title?: string | null;
  description?: string | null;
  cacheMode?: ImageCacheMode;
}

export interface ListImagesOptions {
  limit?: number;
  offset?: number;
}

export interface SignUrlOptions {
  variant?: ImageVariantName | string;
  ttlSeconds?: number;
}

export interface SignedUrlResult {
  url: string;
  cdnUrl: string | null;
  originUrl: string | null;
  objectKey: string | null;
  expiresAt: string;
}

export interface EdgeTelemetryEvent {
  organizationId?: string;
  objectKey?: string;
  cacheStatus: "HIT" | "MISS";
  count?: number;
  bytes?: number;
}

export interface EdgeTelemetryResult {
  accepted: number;
  cacheHits: number;
  originReads: number;
  egressBytesUnmetered: number;
}

export class DenivapxError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: unknown;

  constructor(message: string, status: number, details: unknown = undefined, code: string | null = null) {
    super(message);
    this.name = "DenivapxError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
