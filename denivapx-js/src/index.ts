import type {
  BulkDeleteResult,
  DenivapxOptions,
  EdgeTelemetryEvent,
  EdgeTelemetryResult,
  Image,
  ImageCacheMode,
  ImageUpdateInput,
  ImageUploadInput,
  ImageVariant,
  ImageVariantName,
  ListImagesOptions,
  SignedUrlResult,
  SignUrlOptions,
} from "./types.js";
import { DenivapxError } from "./types.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const FALLBACK_DELETE_CONCURRENCY = 5;

const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

type ApiImageVariant = {
  name: string;
  object_key?: string | null;
  width: number;
  height: number;
  size_bytes: number;
  content_type: string;
  url: string;
  cdn_url?: string | null;
  origin_url?: string | null;
};

type ApiImage = {
  id: string;
  object_key?: string | null;
  filename: string;
  title?: string | null;
  description?: string | null;
  content_type: string;
  size_bytes: number;
  original_size_bytes?: number | null;
  savings_pct?: number;
  width?: number | null;
  height?: number | null;
  exif_stripped?: boolean;
  etag?: string | null;
  version?: string | null;
  cache_mode?: ImageCacheMode;
  cache_control?: string | null;
  variants?: ApiImageVariant[];
  url: string;
  cdn_url?: string | null;
  origin_url?: string | null;
  created_at: string;
};

type ApiSignedUrl = {
  url: string;
  cdn_url?: string | null;
  origin_url?: string | null;
  object_key?: string | null;
  expires_at: string;
};

type ApiEdgeTelemetryResult = {
  accepted: number;
  cache_hits: number;
  origin_reads: number;
  egress_bytes_unmetered: number;
};

type ApiBulkDeleteResponse = {
  deleted_ids: string[];
  not_found_ids: string[];
  deleted_count: number;
};

function toVariant(payload: ApiImageVariant): ImageVariant {
  return {
    name: payload.name,
    objectKey: payload.object_key ?? null,
    width: payload.width,
    height: payload.height,
    sizeBytes: payload.size_bytes,
    contentType: payload.content_type,
    url: payload.url,
    cdnUrl: payload.cdn_url ?? null,
    originUrl: payload.origin_url ?? null,
  };
}

function toImage(payload: ApiImage): Image {
  return {
    id: payload.id,
    objectKey: payload.object_key ?? null,
    filename: payload.filename,
    title: payload.title ?? null,
    description: payload.description ?? null,
    contentType: payload.content_type,
    sizeBytes: payload.size_bytes,
    originalSizeBytes: payload.original_size_bytes ?? null,
    savingsPct: payload.savings_pct ?? 0,
    width: payload.width ?? null,
    height: payload.height ?? null,
    ...(payload.exif_stripped !== undefined ? { exifStripped: payload.exif_stripped } : {}),
    etag: payload.etag ?? null,
    version: payload.version ?? null,
    cacheMode: payload.cache_mode === "revalidate" ? "revalidate" : "immutable",
    cacheControl: payload.cache_control ?? null,
    ...(Array.isArray(payload.variants) ? { variants: payload.variants.map(toVariant) } : {}),
    url: payload.url,
    cdnUrl: payload.cdn_url ?? null,
    originUrl: payload.origin_url ?? null,
    createdAt: payload.created_at,
  };
}

function toBlob(file: ImageUploadInput["file"], contentType: string): Blob {
  if (file instanceof Blob) return file;
  if (file instanceof ArrayBuffer) return new Blob([file], { type: contentType });
  return new Blob([new Uint8Array(file)], { type: contentType });
}

export class ImagesResource {
  constructor(private readonly client: Denivapx) {}

  async upload(input: ImageUploadInput): Promise<Image> {
    const form = new FormData();
    const contentType = input.contentType ?? "application/octet-stream";
    form.append("file", toBlob(input.file, contentType), input.filename);
    if (input.title !== undefined) form.append("title", input.title);
    if (input.description !== undefined) form.append("description", input.description);
    if (input.cacheMode !== undefined) form.append("cache_mode", input.cacheMode);
    return toImage(await this.client.request<ApiImage>("/v1/images", { method: "POST", body: form }));
  }

  async uploadMany(
    inputs: readonly ImageUploadInput[],
    metadata: { title?: string; description?: string; cacheMode?: ImageCacheMode } = {},
  ): Promise<Image[]> {
    if (inputs.length === 0) throw new Error("uploadMany requires at least one image");
    const form = new FormData();
    for (const input of inputs) {
      const contentType = input.contentType ?? "application/octet-stream";
      form.append("files", toBlob(input.file, contentType), input.filename);
    }
    if (metadata.title !== undefined) form.append("title", metadata.title);
    if (metadata.description !== undefined) form.append("description", metadata.description);
    if (metadata.cacheMode !== undefined) form.append("cache_mode", metadata.cacheMode);
    const payload = await this.client.request<ApiImage[]>("/v1/images/bulk", { method: "POST", body: form });
    return payload.map(toImage);
  }

  async list(options: ListImagesOptions = {}): Promise<Image[]> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.offset !== undefined) params.set("offset", String(options.offset));
    const query = params.toString();
    const payload = await this.client.request<ApiImage[]>(`/v1/images${query ? `?${query}` : ""}`);
    return payload.map(toImage);
  }

  async get(imageId: string): Promise<Image> {
    const cleaned = imageId.trim();
    if (!cleaned) throw new Error("imageId is required");
    return toImage(await this.client.request<ApiImage>(`/v1/images/${encodeURIComponent(cleaned)}`));
  }

  /**
   * Atomically replaces an image under a new immutable objectKey (PUT /v1/images/:id)
   * so CDN caches serve the new asset immediately without requiring manual cache purges.
   */
  async replace(imageId: string, input: ImageUploadInput): Promise<Image> {
    const cleaned = imageId.trim();
    if (!cleaned) throw new Error("imageId is required");
    const form = new FormData();
    const contentType = input.contentType ?? "application/octet-stream";
    form.append("file", toBlob(input.file, contentType), input.filename);
    if (input.title !== undefined) form.append("title", input.title);
    if (input.description !== undefined) form.append("description", input.description);
    if (input.cacheMode !== undefined) form.append("cache_mode", input.cacheMode);
    return toImage(
      await this.client.request<ApiImage>(`/v1/images/${encodeURIComponent(cleaned)}`, {
        method: "PUT",
        body: form,
      }),
    );
  }

  /**
   * Update an existing image's metadata (`title`, `description`, `filename`) and/or replace its file (PATCH /v1/images/:id).
   */
  async update(imageId: string, input: ImageUpdateInput): Promise<Image> {
    const cleaned = imageId.trim();
    if (!cleaned) throw new Error("imageId is required");

    const hasMetadata =
      input.title !== undefined || input.description !== undefined || input.filename !== undefined;
    if (input.file === undefined && !hasMetadata) {
      throw new Error("update requires at least one field (file, title, description, or filename)");
    }

    if (input.file !== undefined) {
      const form = new FormData();
      const contentType = input.contentType ?? "application/octet-stream";
      const uploadName = input.filename ?? "updated-image.webp";
      form.append("file", toBlob(input.file, contentType), uploadName);
      if (input.title !== undefined) form.append("title", input.title ?? "");
      if (input.description !== undefined) form.append("description", input.description ?? "");
      if (input.filename !== undefined) form.append("filename", input.filename);
      if (input.cacheMode !== undefined) form.append("cache_mode", input.cacheMode);
      return toImage(
        await this.client.request<ApiImage>(`/v1/images/${encodeURIComponent(cleaned)}`, {
          method: "PATCH",
          body: form,
        }),
      );
    }

    const body: Record<string, string | null> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.description !== undefined) body.description = input.description;
    if (input.filename !== undefined) body.filename = input.filename;

    return toImage(
      await this.client.request<ApiImage>(`/v1/images/${encodeURIComponent(cleaned)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }

  async sign(imageId: string, options: SignUrlOptions = {}): Promise<SignedUrlResult> {
    const cleaned = imageId.trim();
    if (!cleaned) throw new Error("imageId is required");
    const body: Record<string, unknown> = {};
    if (options.variant !== undefined) body.variant = options.variant;
    if (options.ttlSeconds !== undefined) body.ttl_seconds = options.ttlSeconds;
    const payload = await this.client.request<ApiSignedUrl>(`/v1/images/${encodeURIComponent(cleaned)}/sign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      url: payload.url,
      cdnUrl: payload.cdn_url ?? null,
      originUrl: payload.origin_url ?? null,
      objectKey: payload.object_key ?? null,
      expiresAt: payload.expires_at,
    };
  }

  /**
   * Resolves the best delivery URL for an image or variant, preferring the configured
   * CDN domain and immutable objectKey when available.
   */
  getUrl(image: Image, options: { variant?: ImageVariantName | string; preferCdn?: boolean } = {}): string {
    const preferCdn = options.preferCdn ?? true;
    const targetVariant = options.variant
      ? (image.variants ?? []).find((v) => v.name === options.variant)
      : undefined;
    if (targetVariant) {
      if (preferCdn && targetVariant.cdnUrl) return targetVariant.cdnUrl;
      if (preferCdn && this.client.cdnBaseUrl && targetVariant.objectKey) {
        return `${this.client.cdnBaseUrl}/${targetVariant.objectKey.replace(/^\/+/, "")}`;
      }
      return preferCdn ? targetVariant.url : (targetVariant.originUrl ?? targetVariant.url);
    }
    if (preferCdn && image.cdnUrl) return image.cdnUrl;
    if (preferCdn && this.client.cdnBaseUrl && image.objectKey) {
      return `${this.client.cdnBaseUrl}/${image.objectKey.replace(/^\/+/, "")}`;
    }
    return preferCdn ? image.url : (image.originUrl ?? image.url);
  }

  /** Delete a single image by ID, or pass an array of IDs to delete multiple images in one go. */
  async delete(imageId: string): Promise<void>;
  async delete(imageIds: readonly string[]): Promise<BulkDeleteResult>;
  async delete(imageIdOrIds: string | readonly string[]): Promise<void | BulkDeleteResult> {
    if (Array.isArray(imageIdOrIds)) {
      return this.deleteMany(imageIdOrIds);
    }
    const cleaned = (imageIdOrIds as string).trim();
    if (!cleaned) throw new Error("imageId is required");
    await this.client.request<void>(`/v1/images/${encodeURIComponent(cleaned)}`, { method: "DELETE" });
  }

  /** Delete multiple images in a single bulk request (with automatic fallback for older servers). */
  async deleteMany(imageIds: readonly string[]): Promise<BulkDeleteResult> {
    const uniqueIds = Array.from(new Set(imageIds.map((id) => id.trim()).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error("deleteMany requires at least one image ID");
    }

    try {
      const payload = await this.client.request<ApiBulkDeleteResponse>("/v1/images/bulk/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_ids: uniqueIds }),
      });
      return {
        deletedIds: payload.deleted_ids,
        notFoundIds: payload.not_found_ids,
        deletedCount: payload.deleted_count,
      };
    } catch (error) {
      if (!(error instanceof DenivapxError) || (error.status !== 404 && error.status !== 405)) {
        throw error;
      }

      const deletedIds: string[] = [];
      const notFoundIds: string[] = [];
      for (let i = 0; i < uniqueIds.length; i += FALLBACK_DELETE_CONCURRENCY) {
        const batch = uniqueIds.slice(i, i + FALLBACK_DELETE_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(async (id) => {
            await this.client.request<void>(`/v1/images/${encodeURIComponent(id)}`, { method: "DELETE" });
            return id;
          }),
        );
        results.forEach((outcome, index) => {
          const targetId = batch[index]!;
          if (outcome.status === "fulfilled") {
            deletedIds.push(targetId);
          } else if (outcome.reason instanceof DenivapxError && outcome.reason.status === 404) {
            notFoundIds.push(targetId);
          } else {
            throw outcome.reason;
          }
        });
      }
      return {
        deletedIds,
        notFoundIds,
        deletedCount: deletedIds.length,
      };
    }
  }
}

export class TelemetryResource {
  constructor(private readonly client: Denivapx) {}

  async reportEdgeEvents(
    events: readonly EdgeTelemetryEvent[],
    options: { edgeSecret?: string } = {},
  ): Promise<EdgeTelemetryResult> {
    if (events.length === 0) throw new Error("reportEdgeEvents requires at least one event");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (options.edgeSecret) {
      headers["X-DVX-Edge-Secret"] = options.edgeSecret;
    }
    const payload = await this.client.request<ApiEdgeTelemetryResult>("/v1/telemetry/edge", {
      method: "POST",
      headers,
      body: JSON.stringify({
        events: events.map((ev) => ({
          ...(ev.organizationId ? { organization_id: ev.organizationId } : {}),
          ...(ev.objectKey ? { object_key: ev.objectKey } : {}),
          cache_status: ev.cacheStatus,
          ...(ev.count !== undefined ? { count: ev.count } : {}),
          ...(ev.bytes !== undefined ? { bytes: ev.bytes } : {}),
        })),
      }),
    });
    return {
      accepted: payload.accepted,
      cacheHits: payload.cache_hits,
      originReads: payload.origin_reads,
      egressBytesUnmetered: payload.egress_bytes_unmetered,
    };
  }
}

export class Denivapx {
  readonly images: ImagesResource;
  readonly telemetry: TelemetryResource;
  readonly cdnBaseUrl: string | null;
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(options: DenivapxOptions = {}) {
    const resolvedToken = (options.token ?? runtimeEnv?.DENIVAPX_TOKEN ?? "").trim();
    if (!resolvedToken) {
      throw new Error("Denivapx token is required (pass { token } or set process.env.DENIVAPX_TOKEN)");
    }
    this.token = resolvedToken;
    const resolvedBaseUrl = (options.baseUrl ?? runtimeEnv?.DENIVAPX_BASE_URL ?? "").trim();
    if (!resolvedBaseUrl) {
      throw new Error("DENIVAPX_BASE_URL is required (pass { baseUrl } or set process.env.DENIVAPX_BASE_URL)");
    }
    this.baseUrl = resolvedBaseUrl.replace(/\/$/, "");
    const resolvedCdnBase = options.cdnBaseUrl ?? runtimeEnv?.DENIVAPX_CDN_BASE_URL ?? runtimeEnv?.DVX_CDN_BASE_URL;
    this.cdnBaseUrl = resolvedCdnBase ? resolvedCdnBase.replace(/\/+$/, "") : null;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.images = new ImagesResource(this);
    this.telemetry = new TelemetryResource(this);
  }

  /** Create a client directly from `DENIVAPX_TOKEN`, `DENIVAPX_BASE_URL`, and optional `DENIVAPX_CDN_BASE_URL`. */
  static fromEnv(overrides: DenivapxOptions = {}): Denivapx {
    return new Denivapx(overrides);
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.token}`);
    if (!(init.body instanceof FormData)) headers.set("Accept", "application/json");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers, signal: controller.signal });
      if (!response.ok) {
        let details: unknown;
        let code: string | null = null;
        try {
          details = await response.json();
          if (details && typeof details === "object" && "code" in details && typeof details.code === "string") {
            code = details.code;
          }
        } catch {
          details = await response.text();
        }
        throw new DenivapxError(`Denivapx request failed with ${response.status}`, response.status, details, code);
      }
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function createDenivapx(options: DenivapxOptions = {}): Denivapx {
  return new Denivapx(options);
}

export type {
  BulkDeleteResult,
  DenivapxOptions,
  EdgeTelemetryEvent,
  EdgeTelemetryResult,
  Image,
  ImageCacheMode,
  ImageUpdateInput,
  ImageUploadInput,
  ImageVariant,
  ImageVariantName,
  ListImagesOptions,
  SignedUrlResult,
  SignUrlOptions,
} from "./types.js";
export { DenivapxError } from "./types.js";
