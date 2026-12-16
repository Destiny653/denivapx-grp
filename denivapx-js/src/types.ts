export interface DenivapxOptions {
  /** Organization API key. Falls back to `process.env.DENIVAPX_TOKEN` when omitted. */
  token?: string;
  /** Denivapx API base URL. Falls back to `process.env.DENIVAPX_BASE_URL` when omitted. */
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ImageVariant {
  name: "thumb" | "medium" | "large" | string;
  width: number;
  height: number;
  sizeBytes: number;
  contentType: string;
  url: string;
}

export interface Image {
  id: string;
  filename: string;
  title: string | null;
  description: string | null;
  contentType: string;
  sizeBytes: number;
  originalSizeBytes?: number | null;
  width?: number | null;
  height?: number | null;
  exifStripped?: boolean;
  variants?: ImageVariant[];
  url: string;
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
}

export interface ImageUpdateInput {
  /** Optional replacement image bytes/Blob. Automatically converted to .webp by default and cache-busted. */
  file?: Blob | ArrayBuffer | Uint8Array;
  /** Optional updated filename (required if replacing file with raw bytes). */
  filename?: string;
  contentType?: string;
  title?: string | null;
  description?: string | null;
}

export class DenivapxError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details: unknown = undefined) {
    super(message);
    this.name = "DenivapxError";
    this.status = status;
    this.details = details;
  }
}
