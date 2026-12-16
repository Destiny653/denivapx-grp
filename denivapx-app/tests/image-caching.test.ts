import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildImageCacheKey,
  ImageDeliveryCache,
  type OriginFetchResult,
} from '../lib/image-cache'
import {
  computeDeliveryHeaderPolicy,
  deliverCachedImage,
  detectCdnCacheMode,
  ONE_YEAR_SECONDS,
  resolveImageDeliveryUrl,
} from '../lib/image-delivery'
import sharp from 'sharp'

import { generateImageVariantOnDemand, processImageUpload } from '../lib/image-processor'
import {
  defaultWorkspacePolicy,
  type OrganizationRecord,
  type StoredImageRecord,
} from '../lib/server-store'

function makeOrg(overrides: Partial<OrganizationRecord> = {}): OrganizationRecord {
  return {
    ...defaultWorkspacePolicy(),
    id: 'org_alpha',
    owner_user_id: 'user_alpha',
    name: 'Alpha Studio',
    slug: 'alpha-studio',
    avatar_color: '#f97316',
    status: 'active',
    created_at: new Date().toISOString(),
    ...overrides,
  }
}

function makeImage(overrides: Partial<StoredImageRecord> = {}): StoredImageRecord {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])
  return {
    id: 'img_001',
    organization_id: 'org_alpha',
    filename: 'hero-banner.webp',
    title: 'Hero Banner',
    description: null,
    size_bytes: bytes.byteLength,
    original_size_bytes: bytes.byteLength * 2,
    width: 1200,
    height: 800,
    exif_stripped: true,
    content_type: 'image/webp',
    etag: '"a8f92c112233"',
    version: 'a8f92c112233',
    created_at: new Date().toISOString(),
    data: bytes,
    variants: [],
    ...overrides,
  }
}

test('1-3. First request fetches from R2; subsequent and repeated requests serve from cache without extra R2 GETs', async () => {
  const cache = new ImageDeliveryCache({ maxBytes: 1024 * 1024, maxEntries: 50 })
  const org = makeOrg({ custom_domain: 'https://cdn.denivapx.example' })
  const image = makeImage()
  let r2GetCalls = 0

  const mockR2Fetcher = async (): Promise<OriginFetchResult> => {
    r2GetCalls += 1
    return {
      bytes: image.data,
      contentType: image.content_type,
      sizeBytes: image.data.byteLength,
      etag: image.etag,
      version: image.version!,
    }
  }

  // First request -> R2 GET
  const first = await deliverCachedImage({
    image,
    org,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
    originFetcher: mockR2Fetcher,
  })
  assert.equal(first.status, 200)
  assert.equal(first.cacheStatus, 'MISS')
  assert.equal(first.originFetched, true)
  assert.equal(r2GetCalls, 1)

  // Subsequent 9 repeated requests -> all served from cache with 0 additional R2 GETs
  for (let i = 0; i < 9; i++) {
    const res = await deliverCachedImage({
      image,
      org,
      variant: null,
      hasVersionParam: true,
      ifNoneMatch: null,
      edgeCacheHeader: null,
      downloadMode: false,
      corsOrigin: '*',
      method: 'GET',
      cache,
      originFetcher: mockR2Fetcher,
    })
    assert.equal(res.status, 200)
    assert.equal(res.cacheStatus, 'HIT')
    assert.equal(res.originFetched, false)
    assert.equal(res.headers['X-DVX-Cache'], 'HIT')
  }

  assert.equal(r2GetCalls, 1)
  const stats = cache.getStats(org.id)
  assert.equal(stats.total_image_requests, 10)
  assert.equal(stats.r2_get_operations, 1)
  assert.equal(stats.cache_hits, 9)
  assert.equal(stats.cache_misses, 1)
  assert.equal(stats.cache_hit_ratio, 90)
  assert.equal(stats.bytes_served_from_cache, image.data.byteLength * 9)
  assert.equal(stats.bytes_retrieved_from_r2, image.data.byteLength)
})

test('4. Cached images remain available for configured TTL and refresh after expiry', async () => {
  const cache = new ImageDeliveryCache({ maxBytes: 1024 * 1024, maxEntries: 50 })
  let r2GetCalls = 0
  const baseTime = 1_700_000_000_000
  const payload = new Uint8Array([1, 2, 3, 4, 5])

  const fetcher = async (): Promise<OriginFetchResult> => {
    r2GetCalls += 1
    return { bytes: payload, contentType: 'image/webp', sizeBytes: 5, etag: '"v1"', version: 'v1' }
  }

  const r1 = await cache.getOrFetch({
    scope: 'public',
    organizationId: 'org_ttl',
    imageId: 'img_ttl',
    variant: null,
    version: 'v1',
    ttlMs: 60_000,
    nowMs: baseTime,
    fetcher,
  })
  assert.equal(r1.cacheStatus, 'MISS')
  assert.equal(r2GetCalls, 1)

  // Still valid 59 seconds later
  const r2 = await cache.getOrFetch({
    scope: 'public',
    organizationId: 'org_ttl',
    imageId: 'img_ttl',
    variant: null,
    version: 'v1',
    ttlMs: 60_000,
    nowMs: baseTime + 59_000,
    fetcher,
  })
  assert.equal(r2.cacheStatus, 'HIT')
  assert.equal(r2GetCalls, 1)

  // Expired after 61 seconds -> re-fetches from R2
  const r3 = await cache.getOrFetch({
    scope: 'public',
    organizationId: 'org_ttl',
    imageId: 'img_ttl',
    variant: null,
    version: 'v1',
    ttlMs: 60_000,
    nowMs: baseTime + 61_000,
    fetcher,
  })
  assert.equal(r3.cacheStatus, 'MISS')
  assert.equal(r2GetCalls, 2)
})

test('5. Updated images receive new versioned URLs and invalidate stale cached entries', async () => {
  const cache = new ImageDeliveryCache()
  const org = makeOrg({ custom_domain: 'https://cdn.example.com' })
  const v1Bytes = new Uint8Array([10, 20, 30])
  const v2Bytes = new Uint8Array([99, 88, 77, 66])
  const image = makeImage({ data: v1Bytes, size_bytes: v1Bytes.byteLength, version: 'hash_v1', etag: '"hash_v1"' })

  const urlV1 = resolveImageDeliveryUrl({ org, imageId: image.id, origin: 'https://api.example.com', version: image.version })
  assert.match(urlV1, /\?v=hash_v1$/)

  let fetchCalls = 0
  await deliverCachedImage({
    image,
    org,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
    originFetcher: async () => {
      fetchCalls += 1
      return { bytes: image.data, contentType: image.content_type, sizeBytes: image.data.byteLength, etag: image.etag, version: image.version! }
    },
  })
  assert.equal(fetchCalls, 1)

  // Simulate re-optimization / image replacement
  image.data = v2Bytes
  image.size_bytes = v2Bytes.byteLength
  image.version = 'hash_v2'
  image.etag = '"hash_v2"'
  const invalidated = cache.invalidateImage(org.id, image.id)
  assert.equal(invalidated, 1)

  const urlV2 = resolveImageDeliveryUrl({ org, imageId: image.id, origin: 'https://api.example.com', version: image.version })
  assert.notEqual(urlV1, urlV2)
  assert.match(urlV2, /\?v=hash_v2$/)

  const deliveredV2 = await deliverCachedImage({
    image,
    org,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
    originFetcher: async () => {
      fetchCalls += 1
      return { bytes: image.data, contentType: image.content_type, sizeBytes: image.data.byteLength, etag: image.etag, version: image.version! }
    },
  })
  assert.equal(deliveredV2.cacheStatus, 'MISS')
  assert.deepEqual(deliveredV2.body, v2Bytes)
  assert.equal(cache.getStats(org.id).cache_invalidations, 1)
})

test('6. Deleted images are immediately evicted from application cache', async () => {
  const cache = new ImageDeliveryCache()
  const org = makeOrg()
  const image = makeImage()

  await deliverCachedImage({
    image,
    org,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
  })
  assert.equal(cache.getStats(org.id).app_cache_entries, 1)

  cache.invalidateImage(org.id, image.id)
  assert.equal(cache.getStats(org.id).app_cache_entries, 0)
  assert.equal(cache.getStats(org.id).cache_invalidations, 1)
})

test('7-8. Private images enforce non-public caching and strict cross-organization tenant isolation', async () => {
  const cache = new ImageDeliveryCache()
  const orgA = makeOrg({ id: 'org_A', require_signed_urls: true, url_ttl_seconds: 180 })
  const orgB = makeOrg({ id: 'org_B', require_signed_urls: true, url_ttl_seconds: 180 })

  const keyA = buildImageCacheKey({ scope: 'private', organizationId: orgA.id, imageId: 'shared_id', variant: null, version: 'v1' })
  const keyB = buildImageCacheKey({ scope: 'private', organizationId: orgB.id, imageId: 'shared_id', variant: null, version: 'v1' })
  assert.notEqual(keyA, keyB)
  assert.ok(keyA.startsWith('priv:org_A:'))
  assert.ok(keyB.startsWith('priv:org_B:'))

  const bytesA = new Uint8Array([1, 1, 1])
  const bytesB = new Uint8Array([2, 2, 2])
  const imgA = makeImage({ id: 'shared_id', organization_id: orgA.id, data: bytesA, size_bytes: 3 })
  const imgB = makeImage({ id: 'shared_id', organization_id: orgB.id, data: bytesB, size_bytes: 3 })

  const resA = await deliverCachedImage({
    image: imgA,
    org: orgA,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: null,
    method: 'GET',
    cache,
  })

  // Private headers must NEVER allow public CDN caching
  assert.match(resA.headers['Cache-Control'], /^private,/)
  assert.ok(!resA.headers['Cache-Control'].includes('public'))
  assert.equal(resA.headers['CDN-Cache-Control'], 'no-store')
  assert.equal(resA.headers['Cloudflare-CDN-Cache-Control'], 'no-store')
  assert.equal(resA.headers['X-DVX-Cache-Key'], undefined)

  // Org B fetching same imageId gets its own isolated payload, never Org A's cached bytes
  const resB = await deliverCachedImage({
    image: imgB,
    org: orgB,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: null,
    method: 'GET',
    cache,
  })
  assert.deepEqual(resA.body, bytesA)
  assert.deepEqual(resB.body, bytesB)
})

test('9. CDN/Browser cache headers, r2.dev detection, 304 revalidation, and HEAD metadata delivery', async () => {
  const cache = new ImageDeliveryCache()
  const prodOrg = makeOrg({ custom_domain: 'https://cdn.example.com', cache_control_ttl_seconds: ONE_YEAR_SECONDS })
  const devR2Org = makeOrg({ custom_domain: 'https://pub-123456.r2.dev' })
  const image = makeImage()

  assert.equal(detectCdnCacheMode(prodOrg.custom_domain), 'cloudflare_custom_domain')
  assert.equal(detectCdnCacheMode(devR2Org.custom_domain), 'r2_dev_unoptimized')
  assert.equal(detectCdnCacheMode(null), 'origin_direct')

  // Public immutable versioned URL -> 1-year immutable headers
  const immutablePolicy = computeDeliveryHeaderPolicy({
    org: prodOrg,
    imageId: image.id,
    version: image.version!,
    hasVersionParam: true,
  })
  assert.equal(immutablePolicy.cacheControl, 'public, max-age=31536000, immutable')
  assert.equal(immutablePolicy.cdnCacheControl, 'public, max-age=31536000, immutable')
  assert.equal(immutablePolicy.cloudflareCdnCacheControl, 'public, max-age=31536000, immutable')
  assert.equal(immutablePolicy.isImmutable, true)

  // Mutable unversioned URL -> shorter revalidation-friendly policy
  const mutablePolicy = computeDeliveryHeaderPolicy({
    org: prodOrg,
    imageId: image.id,
    version: image.version!,
    hasVersionParam: false,
  })
  assert.equal(mutablePolicy.isImmutable, false)
  assert.match(mutablePolicy.cacheControl, /stale-while-revalidate=86400/)

  // Conditional 304 & HEAD requests must trigger ZERO R2 GETs
  let r2Reads = 0
  const originFetcher = async (): Promise<OriginFetchResult> => {
    r2Reads += 1
    return { bytes: image.data, contentType: image.content_type, sizeBytes: image.data.byteLength, etag: image.etag, version: image.version! }
  }

  const headRes = await deliverCachedImage({
    image,
    org: prodOrg,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'HEAD',
    cache,
    originFetcher,
  })
  assert.equal(headRes.status, 200)
  assert.equal(headRes.body, null)
  assert.equal(r2Reads, 0)

  const notModRes = await deliverCachedImage({
    image,
    org: prodOrg,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: image.etag,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
    originFetcher,
  })
  assert.equal(notModRes.status, 304)
  assert.equal(notModRes.cacheStatus, 'EDGE_304')
  assert.equal(r2Reads, 0)
})

test('10. Cache failures degrade gracefully without breaking image delivery', async () => {
  const cache = new ImageDeliveryCache()
  cache.setSimulatedFailure(true)
  const org = makeOrg()
  const image = makeImage()
  let r2Reads = 0

  const res = await deliverCachedImage({
    image,
    org,
    variant: null,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
    originFetcher: async () => {
      r2Reads += 1
      return { bytes: image.data, contentType: image.content_type, sizeBytes: image.data.byteLength, etag: image.etag, version: image.version! }
    },
  })

  assert.equal(res.status, 200)
  assert.equal(res.cacheStatus, 'BYPASS')
  assert.deepEqual(res.body, image.data)
  assert.equal(r2Reads, 1)
  assert.equal(cache.getStats(org.id).cache_errors, 1)
})

test('11. Concurrent requests for an uncached image coalesce into a single R2 GET', async () => {
  const cache = new ImageDeliveryCache()
  const org = makeOrg()
  const image = makeImage({ id: 'img_concurrent' })
  let r2GetCalls = 0

  const slowR2Fetcher = async (): Promise<OriginFetchResult> => {
    r2GetCalls += 1
    await new Promise((resolve) => setTimeout(resolve, 40))
    return {
      bytes: image.data,
      contentType: image.content_type,
      sizeBytes: image.data.byteLength,
      etag: image.etag,
      version: image.version!,
    }
  }

  // Fire 20 simultaneous requests for the exact same uncached image
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      deliverCachedImage({
        image,
        org,
        variant: null,
        hasVersionParam: true,
        ifNoneMatch: null,
        edgeCacheHeader: null,
        downloadMode: false,
        corsOrigin: '*',
        method: 'GET',
        cache,
        originFetcher: slowR2Fetcher,
      }),
    ),
  )

  assert.equal(r2GetCalls, 1, '20 concurrent cache misses must coalesce into exactly 1 R2 GET')
  assert.equal(results.filter((r) => r.originFetched).length, 1)
  assert.equal(results.filter((r) => r.cacheStatus === 'COALESCED').length, 19)
  for (const r of results) {
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, image.data)
  }

  const stats = cache.getStats(org.id)
  assert.equal(stats.r2_get_operations, 1)
  assert.equal(stats.coalesced_requests, 19)
  assert.equal(stats.total_image_requests, 20)
})

test('12. Strip EXIF & GPS metadata and on-demand thumb/medium variant generation from single stored image', async () => {
  // Create a real 1800x900 JPEG containing camera EXIF metadata
  const sourceWithExif = await sharp({
    create: { width: 1800, height: 900, channels: 3, background: { r: 255, g: 111, b: 26 } },
  })
    .withMetadata({
      exif: {
        IFD0: { Make: 'DenivapxCam', Model: 'Pro-X1', Copyright: 'Private GPS Test' },
      },
    })
    .jpeg({ quality: 85 })
    .toBuffer()

  const srcMeta = await sharp(sourceWithExif).metadata()
  assert.ok(srcMeta.exif && srcMeta.exif.byteLength > 0, 'Test fixture must contain EXIF bytes')

  // Case A: strip_exif = true -> saves ONLY ONE converted image (no pre-saved variants)
  const strippedSingle = await processImageUpload(new Uint8Array(sourceWithExif), 'camera.jpg', 'image/jpeg', {
    auto_convert_format: 'jpeg',
    compression_quality: 82,
    lossless: false,
    max_width: 4000,
    max_height: 4000,
    strip_exif: true,
    generate_variants: true,
  })
  const strippedMeta = await sharp(strippedSingle.bytes).metadata()
  assert.equal(strippedSingle.exifStripped, true)
  assert.equal(strippedMeta.exif, undefined, 'EXIF metadata must be stripped when strip_exif is true')
  assert.equal(strippedSingle.variants.length, 0, 'Only one converted image should be saved on upload')

  // On-demand server generation from the single stored image produces thumb (320w) & medium (800w)
  const thumb = await generateImageVariantOnDemand(strippedSingle.bytes, 'thumb', strippedSingle.contentType)
  const medium = await generateImageVariantOnDemand(strippedSingle.bytes, 'medium', strippedSingle.contentType)
  assert.ok(thumb)
  assert.ok(medium)
  assert.equal(thumb.width, 320)
  assert.equal(medium.width, 800)

  // On-demand delivery via deliverCachedImage caches thumb without storing extra copies
  const cache = new ImageDeliveryCache()
  const org = makeOrg()
  const storedImg = makeImage({
    id: 'img_ondemand',
    data: strippedSingle.bytes,
    content_type: strippedSingle.contentType,
    size_bytes: strippedSingle.optimizedSizeBytes,
    width: strippedSingle.width,
    height: strippedSingle.height,
    variants: [],
  })
  const onDemandVariant = {
    name: 'thumb' as const,
    width: 320,
    height: 160,
    size_bytes: 0,
    content_type: storedImg.content_type,
    data: new Uint8Array(0),
  }
  const firstThumb = await deliverCachedImage({
    image: storedImg,
    org,
    variant: onDemandVariant,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
  })
  assert.equal(firstThumb.status, 200)
  assert.equal(firstThumb.cacheStatus, 'MISS')
  const firstMeta = await sharp(firstThumb.body!).metadata()
  assert.equal(firstMeta.width, 320)

  const secondThumb = await deliverCachedImage({
    image: storedImg,
    org,
    variant: onDemandVariant,
    hasVersionParam: true,
    ifNoneMatch: null,
    edgeCacheHeader: null,
    downloadMode: false,
    corsOrigin: '*',
    method: 'GET',
    cache,
  })
  assert.equal(secondThumb.status, 200)
  assert.equal(secondThumb.cacheStatus, 'HIT')

  // Case B: strip_exif = false preserves EXIF on the single converted image
  const preservedNoVariants = await processImageUpload(new Uint8Array(sourceWithExif), 'camera.jpg', 'image/jpeg', {
    auto_convert_format: 'jpeg',
    compression_quality: 82,
    lossless: false,
    max_width: 4000,
    max_height: 4000,
    strip_exif: false,
    generate_variants: false,
  })
  const preservedMeta = await sharp(preservedNoVariants.bytes).metadata()
  assert.equal(preservedNoVariants.exifStripped, false)
  assert.ok(preservedMeta.exif && preservedMeta.exif.byteLength > 0, 'EXIF metadata must be preserved when strip_exif is false')
  assert.equal(preservedNoVariants.variants.length, 0)
})

test('13. New PNG and JPEG uploads save in .webp by default', async () => {
  const defaultPolicy = defaultWorkspacePolicy()
  assert.equal(defaultPolicy.auto_convert_format, 'webp')

  const pngBuf = await sharp({
    create: { width: 400, height: 240, channels: 4, background: { r: 255, g: 111, b: 26, alpha: 0.85 } },
  })
    .png()
    .toBuffer()

  const pngProcessed = await processImageUpload(new Uint8Array(pngBuf), 'logo.png', 'image/png', {
    auto_convert_format: defaultPolicy.auto_convert_format,
    compression_quality: defaultPolicy.compression_quality,
    lossless: defaultPolicy.lossless,
    max_width: defaultPolicy.max_width,
    max_height: defaultPolicy.max_height,
    strip_exif: defaultPolicy.strip_exif,
    generate_variants: defaultPolicy.generate_variants,
  })
  assert.equal(pngProcessed.filename, 'logo.webp')
  assert.equal(pngProcessed.contentType, 'image/webp')
  assert.equal(Buffer.from(pngProcessed.bytes.slice(0, 4)).toString('ascii'), 'RIFF')
  assert.equal(Buffer.from(pngProcessed.bytes.slice(8, 12)).toString('ascii'), 'WEBP')
})


