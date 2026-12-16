import {
  buildImageCacheKey,
  getImageDeliveryCache,
  type CacheAccessScope,
  type ImageDeliveryCache,
  type OriginFetchResult,
} from './image-cache'
import { generateImageVariantOnDemand } from './image-processor'
import {
  getImageDeliveryBytes,
  signDeliveryParams,
  type OrganizationRecord,
  type StoredImageRecord,
  type StoredImageVariant,
} from './server-store'

export const ONE_YEAR_SECONDS = 31_536_000
export const MUTABLE_DEFAULT_BROWSER_TTL = 3600
export const MUTABLE_DEFAULT_CDN_TTL = 86_400

export type CdnCacheMode = 'cloudflare_custom_domain' | 'r2_dev_unoptimized' | 'origin_direct'

export type DeliveryHeaderPolicy = {
  cacheControl: string
  cdnCacheControl: string
  cloudflareCdnCacheControl: string
  vary: string
  cacheTag: string
  isImmutable: boolean
  scope: CacheAccessScope
  cdnMode: CdnCacheMode
}

/**
 * Cloudflare R2 `*.r2.dev` public development URLs are rate-limited and do NOT
 * provide production Cloudflare CDN edge caching behavior. Detect them explicitly
 * so operators and delivery diagnostics can flag unoptimized R2 dev domains.
 */
export function detectCdnCacheMode(customDomain: string | null | undefined): CdnCacheMode {
  if (!customDomain || !customDomain.trim()) return 'origin_direct'
  try {
    const parsed = new URL(customDomain.trim())
    const host = parsed.hostname.toLowerCase()
    if (host === 'r2.dev' || host.endsWith('.r2.dev')) {
      return 'r2_dev_unoptimized'
    }
    return 'cloudflare_custom_domain'
  } catch {
    return 'origin_direct'
  }
}

export function extractImageVersion(image: Pick<StoredImageRecord, 'etag' | 'version'>): string {
  if (image.version && image.version.trim()) return image.version.trim()
  return image.etag.replace(/"/g, '').slice(0, 12) || 'v1'
}

/**
 * Generates a versioned, content-addressed delivery URL without querying R2/storage.
 * When an image is updated or re-optimized, its version hash changes so browsers and
 * Cloudflare CDN automatically fetch the fresh object while older URLs stay safely cached.
 */
export function resolveImageDeliveryUrl(params: {
  org: OrganizationRecord | undefined
  imageId: string
  origin: string
  variant?: 'thumb' | 'medium' | null
  version?: string
}): string {
  const { org, imageId, origin, variant = null, version } = params
  const base = org?.custom_domain ? org.custom_domain.replace(/\/+$/, '') : origin
  const url = new URL(`${base}/v1/images/${imageId}/file`)
  if (variant) {
    url.searchParams.set('variant', variant)
  }
  if (version) {
    url.searchParams.set('v', version.replace(/"/g, '').slice(0, 12))
  }
  if (org?.require_signed_urls) {
    const { exp, sig } = signDeliveryParams(imageId, variant, org.url_ttl_seconds)
    url.searchParams.set('exp', String(exp))
    url.searchParams.set('sig', sig)
  }
  return url.toString()
}

/**
 * Computes multi-layer HTTP caching headers tailored to:
 * 1. Public + Immutable (versioned URL `?v=...`): 1-year browser + Cloudflare CDN immutable caching
 * 2. Public + Mutable (unversioned URL): shorter browser TTL + ETag revalidation + stale-while-revalidate
 * 3. Private (signed/authenticated workspace): strictly private, zero public CDN caching (`no-store` at CDN)
 */
export function computeDeliveryHeaderPolicy(params: {
  org: OrganizationRecord | undefined
  imageId: string
  version: string
  hasVersionParam: boolean
  signedUrlExpiresAtSec?: number | null
}): DeliveryHeaderPolicy {
  const { org, imageId, version, hasVersionParam, signedUrlExpiresAtSec } = params
  const isPrivate = Boolean(org?.require_signed_urls)
  const configuredTtl = org ? org.cache_control_ttl_seconds : ONE_YEAR_SECONDS
  const cdnMode = detectCdnCacheMode(org?.custom_domain)
  const orgTag = org ? `org:${org.id}` : 'org:unknown'
  const cacheTag = `${orgTag},img:${imageId},ver:${version}`

  if (isPrivate) {
    const nowSec = Math.floor(Date.now() / 1000)
    const remainingSignedTtl =
      signedUrlExpiresAtSec && signedUrlExpiresAtSec > nowSec
        ? signedUrlExpiresAtSec - nowSec
        : org?.url_ttl_seconds ?? 300
    // Cap browser private cache to at most 5 minutes and never exceed signed URL lifetime
    const privateBrowserTtl = Math.max(0, Math.min(300, remainingSignedTtl, configuredTtl))
    return {
      cacheControl:
        privateBrowserTtl > 0
          ? `private, max-age=${privateBrowserTtl}, must-revalidate`
          : 'private, no-store',
      cdnCacheControl: 'no-store',
      cloudflareCdnCacheControl: 'no-store',
      vary: 'Origin, Authorization, Cookie',
      cacheTag,
      isImmutable: false,
      scope: 'private',
      cdnMode,
    }
  }

  // Public image
  if (hasVersionParam && configuredTtl >= 86_400) {
    // Versioned URL -> immutable long-lived cache (default 1 year)
    const immutableTtl = Math.min(ONE_YEAR_SECONDS, Math.max(86_400, configuredTtl))
    return {
      cacheControl: `public, max-age=${immutableTtl}, immutable`,
      cdnCacheControl: `public, max-age=${immutableTtl}, immutable`,
      cloudflareCdnCacheControl: `public, max-age=${immutableTtl}, immutable`,
      vary: 'Origin, Accept',
      cacheTag,
      isImmutable: true,
      scope: 'public',
      cdnMode,
    }
  }

  // Mutable unversioned public URL -> revalidation-friendly caching
  const mutableBrowserTtl = Math.min(configuredTtl, MUTABLE_DEFAULT_BROWSER_TTL)
  const mutableCdnTtl = Math.min(configuredTtl, MUTABLE_DEFAULT_CDN_TTL)
  return {
    cacheControl: `public, max-age=${mutableBrowserTtl}, s-maxage=${mutableCdnTtl}, stale-while-revalidate=86400`,
    cdnCacheControl: `public, max-age=${mutableCdnTtl}, stale-while-revalidate=86400`,
    cloudflareCdnCacheControl: `public, max-age=${mutableCdnTtl}, stale-while-revalidate=86400`,
    vary: 'Origin, Accept',
    cacheTag,
    isImmutable: false,
    scope: 'public',
    cdnMode,
  }
}

export type DeliverImageOptions = {
  image: StoredImageRecord
  org: OrganizationRecord | undefined
  variant: StoredImageVariant | null
  hasVersionParam: boolean
  ifNoneMatch: string | null
  edgeCacheHeader: string | null
  downloadMode: boolean
  corsOrigin: string | null
  method: 'GET' | 'HEAD'
  signedUrlExpiresAtSec?: number | null
  cache?: ImageDeliveryCache
  originFetcher?: () => Promise<OriginFetchResult>
}

export type DeliverImageResult = {
  status: 200 | 304
  headers: Record<string, string>
  body: Uint8Array | null
  cacheStatus: 'HIT' | 'MISS' | 'COALESCED' | 'BYPASS' | 'EDGE_304'
  originFetched: boolean
}

/**
 * Core Image Delivery pipeline — completely decoupled from storage management APIs.
 * - Serves 304 Not Modified without reading R2/origin bytes
 * - Serves HEAD strictly from metadata (0 R2 GET/HEAD calls)
 * - Serves GET through the multi-layer app LRU cache with single-flight coalescing
 */
export async function deliverCachedImage(options: DeliverImageOptions): Promise<DeliverImageResult> {
  const startedAt = performance.now()
  const {
    image,
    org,
    variant,
    hasVersionParam,
    ifNoneMatch,
    edgeCacheHeader,
    downloadMode,
    corsOrigin,
    method,
    signedUrlExpiresAtSec,
    cache = getImageDeliveryCache(),
  } = options

  const version = extractImageVersion(image)
  const variantName = variant ? variant.name : null
  const contentType = variant ? variant.content_type : image.content_type
  const contentLength = variant ? variant.size_bytes : image.size_bytes
  const etag = variant ? `"${image.etag.replace(/"/g, '')}-${variant.name}"` : image.etag

  const baseFilename = variant
    ? image.filename.replace(/(\.[^.]+)$/, `-${variant.name}$1`)
    : image.filename
  const safeFilename = baseFilename.replace(/["\\\r\n]/g, '_')

  const policy = computeDeliveryHeaderPolicy({
    org,
    imageId: image.id,
    version,
    hasVersionParam,
    signedUrlExpiresAtSec,
  })

  const cacheKeyHint = buildImageCacheKey({
    scope: policy.scope,
    organizationId: image.organization_id,
    imageId: image.id,
    variant: variantName,
    version,
  })

  const headers: Record<string, string> = {
    'Content-Type': contentType || 'application/octet-stream',
    ...(contentLength > 0 ? { 'Content-Length': String(contentLength) } : {}),
    'Content-Disposition': `${downloadMode ? 'attachment' : 'inline'}; filename="${safeFilename}"`,
    'Cache-Control': policy.cacheControl,
    'CDN-Cache-Control': policy.cdnCacheControl,
    'Cloudflare-CDN-Cache-Control': policy.cloudflareCdnCacheControl,
    'Cache-Tag': policy.cacheTag,
    ETag: etag,
    Vary: policy.vary,
    'X-DVX-Storage-Driver': org?.storage_driver || 'DVX_OBJECT_STORE',
    'X-DVX-CDN-Mode': policy.cdnMode,
    'X-DVX-Asset-Version': version,
    'X-DVX-Cache-Scope': policy.scope,
  }
  if (policy.scope === 'public') {
    headers['X-DVX-Cache-Key'] = cacheKeyHint
  }
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin
  }

  // 1. Browser / Edge conditional revalidation (304 Not Modified) — 0 origin/R2 reads
  const normalizedIfNoneMatch = ifNoneMatch?.trim()
  if (
    (normalizedIfNoneMatch && (normalizedIfNoneMatch === etag || normalizedIfNoneMatch === `W/${etag}`)) ||
    edgeCacheHeader?.toUpperCase() === 'HIT'
  ) {
    cache.recordEdge304Hit(image.organization_id, contentLength, performance.now() - startedAt)
    headers['X-DVX-Cache'] = 'HIT'
    return {
      status: 304,
      headers,
      body: null,
      cacheStatus: 'EDGE_304',
      originFetched: false,
    }
  }

  // 2. HEAD requests served purely from metadata (zero R2 HEAD/GET calls)
  if (method === 'HEAD') {
    cache.recordMetadataHeadHit(image.organization_id, performance.now() - startedAt)
    headers['X-DVX-Cache'] = 'HIT'
    return {
      status: 200,
      headers,
      body: null,
      cacheStatus: 'HIT',
      originFetched: false,
    }
  }

  // 3. GET via application-level LRU cache + single-flight coalescing
  const fetcher: () => Promise<OriginFetchResult> =
    options.originFetcher ??
    (async () => {
      if (variantName) {
        const preStored = getImageDeliveryBytes(image, variantName)
        if (preStored.byteLength > 0) {
          return {
            bytes: preStored,
            contentType: contentType || 'application/octet-stream',
            sizeBytes: preStored.byteLength,
            etag,
            version,
          }
        }
        const primaryBytes = getImageDeliveryBytes(image, null)
        const generated = await generateImageVariantOnDemand(primaryBytes, variantName, image.content_type, {
          quality: org?.compression_quality,
          lossless: org?.lossless,
        })
        if (generated && generated.bytes.byteLength > 0) {
          return {
            bytes: generated.bytes,
            contentType: generated.content_type,
            sizeBytes: generated.bytes.byteLength,
            etag,
            version,
          }
        }
        return {
          bytes: primaryBytes,
          contentType: image.content_type || 'application/octet-stream',
          sizeBytes: primaryBytes.byteLength,
          etag,
          version,
        }
      }
      const bytes = getImageDeliveryBytes(image, null)
      return {
        bytes,
        contentType: contentType || 'application/octet-stream',
        sizeBytes: bytes.byteLength || contentLength,
        etag,
        version,
      }
    })

  const cacheTtlMs =
    policy.scope === 'private'
      ? Math.min(300, org?.url_ttl_seconds ?? 300) * 1000
      : Math.min(86_400, org?.cache_control_ttl_seconds ?? 86_400) * 1000

  const result = await cache.getOrFetch({
    scope: policy.scope,
    organizationId: image.organization_id,
    imageId: image.id,
    variant: variantName,
    version,
    ttlMs: cacheTtlMs,
    fetcher,
  })

  headers['Content-Length'] = String(result.payload.bytes.byteLength)
  headers['X-DVX-Cache'] = result.cacheStatus

  return {
    status: 200,
    headers,
    body: result.payload.bytes,
    cacheStatus: result.cacheStatus,
    originFetched: result.originFetched,
  }
}
