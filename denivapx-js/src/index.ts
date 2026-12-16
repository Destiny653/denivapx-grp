import type {
  BulkDeleteResult,
  DenivapxOptions,
  Image,
  ImageUpdateInput,
  ImageUploadInput,
  ImageVariant,
} from "./types.js";
import { DenivapxError } from "./types.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const FALLBACK_DELETE_CONCURRENCY = 5;

const runtimeEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

type ApiImageVariant = {
  name: string;
  width: number;
  height: number;
  size_bytes: number;
  content_type: string;
  url: string;
};

type ApiImage = {
  id: string;
  filename: string;
  title?: string | null;
  description?: string | null;
  content_type: string;
  size_bytes: number;
  original_size_bytes?: number | null;
  width?: number | null;
  height?: number | null;
  exif_stripped?: boolean;
  variants?: ApiImageVariant[];
  url: string;
  created_at: string;
};

type ApiBulkDeleteResponse = {
  deleted_ids: string[];
  not_found_ids: string[];
  deleted_count: number;
};

function toVariant(payload: ApiImageVariant): ImageVariant {
  return {
    name: payload.name,
    width: payload.width,
    height: payload.height,
    sizeBytes: payload.size_bytes,
    contentType: payload.content_type,
    url: payload.url,
  };
}

function toImage(payload: ApiImage): Image {
  return {
    id: payload.id,
    filename: payload.filename,
    title: payload.title ?? null,
    description: payload.description ?? null,
    contentType: payload.content_type,
    sizeBytes: payload.size_bytes,
    originalSizeBytes: payload.original_size_bytes ?? null,
    width: payload.width ?? null,
    height: payload.height ?? null,
    ...(payload.exif_stripped !== undefined ? { exifStripped: payload.exif_stripped } : {}),
    ...(Array.isArray(payload.variants) ? { variants: payload.variants.map(toVariant) } : {}),
    url: payload.url,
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
    return toImage(await this.client.request<ApiImage>("/v1/images", { method: "POST", body: form }));
  }

  async uploadMany(inputs: readonly ImageUploadInput[], metadata: { title?: string; description?: string } = {}): Promise<Image[]> {
    if (inputs.length === 0) throw new Error("uploadMany requires at least one image");
    const form = new FormData();
    for (const input of inputs) {
      const contentType = input.contentType ?? "application/octet-stream";
      form.append("files", toBlob(input.file, contentType), input.filename);
    }
    if (metadata.title !== undefined) form.append("title", metadata.title);
    if (metadata.description !== undefined) form.append("description", metadata.description);
    const payload = await this.client.request<ApiImage[]>("/v1/images/bulk", { method: "POST", body: form });
    return payload.map(toImage);
  }

  async list(): Promise<Image[]> {
    const payload = await this.client.request<ApiImage[]>("/v1/images");
    return payload.map(toImage);
  }

  async get(imageId: string): Promise<Image> {
    const cleaned = imageId.trim();
    if (!cleaned) throw new Error("imageId is required");
    return toImage(await this.client.request<ApiImage>(`/v1/images/${encodeURIComponent(cleaned)}`));
  }

  /**
   * Update an existing image's metadata (`title`, `description`, `filename`) and/or replace its file.
   * When replacing `file`, the image is re-converted (default `.webp`), cache-invalidated, and assigned a new version URL.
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
      // Seamless fallback if targeting an older server without /v1/images/bulk/delete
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

export class Denivapx {
  readonly images: ImagesResource;
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor(options: DenivapxOptions = {}) {
    const resolvedToken = (options.token ?? runtimeEnv?.DENIVAPX_TOKEN ?? "").trim();
    if (!resolvedToken) {
      throw new Error("DENIVAPX_TOKEN is required (pass { token } or set process.env.DENIVAPX_TOKEN)");
    }
    this.token = resolvedToken;
    const resolvedBaseUrl = (options.baseUrl ?? runtimeEnv?.DENIVAPX_BASE_URL ?? "").trim();
    if (!resolvedBaseUrl) {
      throw new Error("DENIVAPX_BASE_URL is required (pass { baseUrl } or set process.env.DENIVAPX_BASE_URL)");
    }
    this.baseUrl = resolvedBaseUrl.replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.images = new ImagesResource(this);
  }

  /** Create a client directly from `DENIVAPX_TOKEN` and `DENIVAPX_BASE_URL` environment variables. */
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
        try { details = await response.json(); } catch { details = await response.text(); }
        throw new DenivapxError(`Denivapx request failed with ${response.status}`, response.status, details);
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
  Image,
  ImageUpdateInput,
  ImageUploadInput,
  ImageVariant,
} from "./types.js";
export { DenivapxError } from "./types.js";
