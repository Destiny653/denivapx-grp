export type CacheAccessScope = 'public' | 'private'

export type CachedImagePayload = {
  bytes: Uint8Array
  contentType: string
  sizeBytes: number
  etag: string
  version: string
  organizationId: string
  imageId: string
  variant: string | null
  scope: CacheAccessScope
  cachedAtMs: number
  expiresAtMs: number
}

export type CacheStatsSnapshot = {
  total_image_requests: number
  cache_hits: number
  app_cache_hits: number
  edge_304_hits: number
  cache_misses: number
  r2_get_operations: number
  coalesced_requests: number
  cache_hit_ratio: number
  cache_invalidations: number
  avg_delivery_time_ms: number
  bytes_served_from_cache: number
  bytes_retrieved_from_r2: number
  app_cache_entries: number
  app_cache_bytes: number
  app_cache_max_bytes: number
  cache_errors: number
}

type OrgCacheCounters = {
  totalRequests: number
  appCacheHits: number
  edge304Hits: number
  cacheMisses: number
  r2GetOps: number
  coalescedRequests: number
  cacheInvalidations: number
  totalDeliveryTimeMs: number
  bytesServedFromCache: number
  bytesRetrievedFromR2: number
  cacheErrors: number
}

export type ImageCacheConfig = {
  enabled: boolean
  maxBytes: number
  maxEntries: number
  defaultPublicTtlMs: number
  defaultPrivateTtlMs: number
}

export type OriginFetchResult = {
  bytes: Uint8Array
  contentType: string
  sizeBytes: number
  etag: string
  version: string
}

export type CacheLookupResult = {
  payload: CachedImagePayload
  cacheStatus: 'HIT' | 'MISS' | 'COALESCED' | 'BYPASS'
  originFetched: boolean
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const num = Number(raw)
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback
}

export function getDefaultImageCacheConfig(): ImageCacheConfig {
  const enabledRaw = (process.env.DVX_APP_CACHE_ENABLED ?? 'true').trim().toLowerCase()
  return {
    enabled: enabledRaw !== 'false' && enabledRaw !== '0',
    maxBytes: parsePositiveInt(process.env.DVX_APP_CACHE_MAX_BYTES, 64 * 1024 * 1024), // 64 MB default
    maxEntries: parsePositiveInt(process.env.DVX_APP_CACHE_MAX_ENTRIES, 500),
    defaultPublicTtlMs: parsePositiveInt(process.env.DVX_APP_CACHE_TTL_SECONDS, 86_400) * 1000, // 24h in-app RAM
    defaultPrivateTtlMs: parsePositiveInt(process.env.DVX_APP_PRIVATE_CACHE_TTL_SECONDS, 300) * 1000, // 5m private RAM
  }
}

/**
 * Builds a strictly tenant-isolated cache key.
 * Private assets include the organization scope and 'priv' prefix so one
 * organization can never read another organization's cached private image.
 */
export function buildImageCacheKey(params: {
  scope: CacheAccessScope
  organizationId: string
  imageId: string
  variant: string | null
  version: string
}): string {
  const prefix = params.scope === 'private' ? 'priv' : 'pub'
  const variantKey = params.variant || 'original'
  return `${prefix}:${params.organizationId}:${params.imageId}:${variantKey}:${params.version}`
}

function emptyCounters(): OrgCacheCounters {
  return {
    totalRequests: 0,
    appCacheHits: 0,
    edge304Hits: 0,
    cacheMisses: 0,
    r2GetOps: 0,
    coalescedRequests: 0,
    cacheInvalidations: 0,
    totalDeliveryTimeMs: 0,
    bytesServedFromCache: 0,
    bytesRetrievedFromR2: 0,
    cacheErrors: 0,
  }
}

/**
 * Application-level LRU cache with:
 * - Strict tenant & scope key isolation (public vs private)
 * - Single-flight request coalescing for concurrent cache misses
 * - Byte-budget and entry-count LRU eviction
 * - Graceful failure degradation (cache backend errors never break delivery)
 * - Per-organization delivery & R2 read telemetry
 */
export class ImageDeliveryCache {
  private entries = new Map<string, CachedImagePayload>()
  private inFlight = new Map<string, Promise<CachedImagePayload>>()
  private countersByOrg = new Map<string, OrgCacheCounters>()
  private totalCachedBytes = 0
  private config: ImageCacheConfig
  private simulateCacheFailure = false

  constructor(config?: Partial<ImageCacheConfig>) {
    this.config = { ...getDefaultImageCacheConfig(), ...config }
  }

  public configure(partial: Partial<ImageCacheConfig>) {
    this.config = { ...this.config, ...partial }
    this.evictIfNeeded()
  }

  public getConfig(): ImageCacheConfig {
    return { ...this.config }
  }

  /** Used in tests to verify graceful degradation when cache fails. */
  public setSimulatedFailure(shouldFail: boolean) {
    this.simulateCacheFailure = shouldFail
  }

  private getOrgCounters(organizationId: string): OrgCacheCounters {
    let counters = this.countersByOrg.get(organizationId)
    if (!counters) {
      counters = emptyCounters()
      this.countersByOrg.set(organizationId, counters)
    }
    return counters
  }

  private safeRead(key: string, nowMs: number): CachedImagePayload | null {
    if (this.simulateCacheFailure) {
      throw new Error('Simulated cache read failure')
    }
    const existing = this.entries.get(key)
    if (!existing) return null
    if (existing.expiresAtMs <= nowMs) {
      this.entries.delete(key)
      this.totalCachedBytes = Math.max(0, this.totalCachedBytes - existing.sizeBytes)
      return null
    }
    // LRU touch: move to end of Map iteration order
    this.entries.delete(key)
    this.entries.set(key, existing)
    return existing
  }

  private safeWrite(key: string, payload: CachedImagePayload) {
    if (this.simulateCacheFailure) {
      throw new Error('Simulated cache write failure')
    }
    if (!this.config.enabled || payload.sizeBytes <= 0 || payload.sizeBytes > this.config.maxBytes) {
      return
    }
    const prev = this.entries.get(key)
    if (prev) {
      this.totalCachedBytes = Math.max(0, this.totalCachedBytes - prev.sizeBytes)
      this.entries.delete(key)
    }
    this.entries.set(key, payload)
    this.totalCachedBytes += payload.sizeBytes
    this.evictIfNeeded()
  }

  private evictIfNeeded() {
    while (
      this.entries.size > this.config.maxEntries ||
      this.totalCachedBytes > this.config.maxBytes
    ) {
      const oldestKey = this.entries.keys().next().value as string | undefined
      if (!oldestKey) break
      const oldest = this.entries.get(oldestKey)
      this.entries.delete(oldestKey)
      if (oldest) {
        this.totalCachedBytes = Math.max(0, this.totalCachedBytes - oldest.sizeBytes)
      }
    }
  }

  /**
   * Resolves an image payload using:
   * 1. Application-level LRU cache (returns HIT, 0 R2 reads)
   * 2. Single-flight in-flight promise (returns COALESCED, shares 1 R2 read)
   * 3. Origin/R2 fetch (returns MISS, increments R2 GET counter, stores in cache)
   * If cache operations throw, gracefully bypasses cache and fetches directly.
   */
  public async getOrFetch(params: {
    scope: CacheAccessScope
    organizationId: string
    imageId: string
    variant: string | null
    version: string
    ttlMs?: number
    fetcher: () => Promise<OriginFetchResult>
    nowMs?: number
  }): Promise<CacheLookupResult> {
    const startedAt = performance.now()
    const nowMs = params.nowMs ?? Date.now()
    const counters = this.getOrgCounters(params.organizationId)
    counters.totalRequests += 1

    const key = buildImageCacheKey(params)

    // 1. Try cache lookup
    if (this.config.enabled) {
      try {
        const hit = this.safeRead(key, nowMs)
        if (hit) {
          counters.appCacheHits += 1
          counters.bytesServedFromCache += hit.sizeBytes
          counters.totalDeliveryTimeMs += performance.now() - startedAt
          return { payload: hit, cacheStatus: 'HIT', originFetched: false }
        }
      } catch {
        counters.cacheErrors += 1
        // Graceful fallback to direct origin read
        const direct = await params.fetcher()
        counters.cacheMisses += 1
        counters.r2GetOps += 1
        counters.bytesRetrievedFromR2 += direct.sizeBytes
        counters.totalDeliveryTimeMs += performance.now() - startedAt
        const fallbackPayload: CachedImagePayload = {
          bytes: direct.bytes,
          contentType: direct.contentType,
          sizeBytes: direct.sizeBytes,
          etag: direct.etag,
          version: direct.version,
          organizationId: params.organizationId,
          imageId: params.imageId,
          variant: params.variant,
          scope: params.scope,
          cachedAtMs: nowMs,
          expiresAtMs: nowMs,
        }
        return { payload: fallbackPayload, cacheStatus: 'BYPASS', originFetched: true }
      }
    }

    // 2. Single-flight coalescing: prevent stampede of concurrent R2 reads
    const existingFlight = this.inFlight.get(key)
    if (existingFlight) {
      const sharedPayload = await existingFlight
      counters.coalescedRequests += 1
      counters.appCacheHits += 1
      counters.bytesServedFromCache += sharedPayload.sizeBytes
      counters.totalDeliveryTimeMs += performance.now() - startedAt
      return { payload: sharedPayload, cacheStatus: 'COALESCED', originFetched: false }
    }

    // 3. Cache miss -> single origin/R2 fetch
    const effectiveTtlMs =
      params.ttlMs ??
      (params.scope === 'private' ? this.config.defaultPrivateTtlMs : this.config.defaultPublicTtlMs)

    const flightPromise = (async (): Promise<CachedImagePayload> => {
      const originResult = await params.fetcher()
      const payload: CachedImagePayload = {
        bytes: originResult.bytes,
        contentType: originResult.contentType,
        sizeBytes: originResult.sizeBytes,
        etag: originResult.etag,
        version: originResult.version,
        organizationId: params.organizationId,
        imageId: params.imageId,
        variant: params.variant,
        scope: params.scope,
        cachedAtMs: nowMs,
        expiresAtMs: nowMs + Math.max(1000, effectiveTtlMs),
      }
      try {
        this.safeWrite(key, payload)
      } catch {
        counters.cacheErrors += 1
      }
      return payload
    })()

    this.inFlight.set(key, flightPromise)
    try {
      const payload = await flightPromise
      counters.cacheMisses += 1
      counters.r2GetOps += 1
      counters.bytesRetrievedFromR2 += payload.sizeBytes
      counters.totalDeliveryTimeMs += performance.now() - startedAt
      return { payload, cacheStatus: 'MISS', originFetched: true }
    } finally {
      this.inFlight.delete(key)
    }
  }

  /** Record a 304 Not Modified / CDN edge cache hit (0 R2 GET ops). */
  public recordEdge304Hit(organizationId: string, bytesSaved: number, durationMs = 0) {
    const counters = this.getOrgCounters(organizationId)
    counters.totalRequests += 1
    counters.edge304Hits += 1
    counters.bytesServedFromCache += Math.max(0, bytesSaved)
    counters.totalDeliveryTimeMs += Math.max(0, durationMs)
  }

  /** Record a HEAD metadata delivery that did not require fetching object bytes from R2. */
  public recordMetadataHeadHit(organizationId: string, durationMs = 0) {
    const counters = this.getOrgCounters(organizationId)
    counters.totalRequests += 1
    counters.appCacheHits += 1
    counters.totalDeliveryTimeMs += Math.max(0, durationMs)
  }

  /** Invalidate all cached variants & scopes for a specific image. */
  public invalidateImage(organizationId: string, imageId: string): number {
    let removed = 0
    for (const [key, entry] of this.entries.entries()) {
      if (entry.organizationId === organizationId && entry.imageId === imageId) {
        this.entries.delete(key)
        this.totalCachedBytes = Math.max(0, this.totalCachedBytes - entry.sizeBytes)
        removed += 1
      }
    }
    const counters = this.getOrgCounters(organizationId)
    counters.cacheInvalidations += Math.max(1, removed)
    return removed
  }

  /** Invalidate every cached entry belonging to an organization (e.g., purge or policy switch). */
  public invalidateOrganization(organizationId: string): number {
    let removed = 0
    for (const [key, entry] of this.entries.entries()) {
      if (entry.organizationId === organizationId) {
        this.entries.delete(key)
        this.totalCachedBytes = Math.max(0, this.totalCachedBytes - entry.sizeBytes)
        removed += 1
      }
    }
    const counters = this.getOrgCounters(organizationId)
    counters.cacheInvalidations += removed > 0 ? removed : 1
    return removed
  }

  /** Clear entire cache (mainly for testing). */
  public clearAll() {
    this.entries.clear()
    this.inFlight.clear()
    this.countersByOrg.clear()
    this.totalCachedBytes = 0
    this.simulateCacheFailure = false
  }

  public getStats(organizationId?: string): CacheStatsSnapshot {
    let agg: OrgCacheCounters
    let entryCount = 0
    let entryBytes = 0

    if (organizationId) {
      agg = this.countersByOrg.get(organizationId) ?? emptyCounters()
      for (const entry of this.entries.values()) {
        if (entry.organizationId === organizationId) {
          entryCount += 1
          entryBytes += entry.sizeBytes
        }
      }
    } else {
      agg = emptyCounters()
      for (const c of this.countersByOrg.values()) {
        agg.totalRequests += c.totalRequests
        agg.appCacheHits += c.appCacheHits
        agg.edge304Hits += c.edge304Hits
        agg.cacheMisses += c.cacheMisses
        agg.r2GetOps += c.r2GetOps
        agg.coalescedRequests += c.coalescedRequests
        agg.cacheInvalidations += c.cacheInvalidations
        agg.totalDeliveryTimeMs += c.totalDeliveryTimeMs
        agg.bytesServedFromCache += c.bytesServedFromCache
        agg.bytesRetrievedFromR2 += c.bytesRetrievedFromR2
        agg.cacheErrors += c.cacheErrors
      }
      entryCount = this.entries.size
      entryBytes = this.totalCachedBytes
    }

    const totalHits = agg.appCacheHits + agg.edge304Hits
    const hitRatio = agg.totalRequests > 0 ? (totalHits / agg.totalRequests) * 100 : 0
    const avgDeliveryMs = agg.totalRequests > 0 ? agg.totalDeliveryTimeMs / agg.totalRequests : 0

    return {
      total_image_requests: agg.totalRequests,
      cache_hits: totalHits,
      app_cache_hits: agg.appCacheHits,
      edge_304_hits: agg.edge304Hits,
      cache_misses: agg.cacheMisses,
      r2_get_operations: agg.r2GetOps,
      coalesced_requests: agg.coalescedRequests,
      cache_hit_ratio: Number(hitRatio.toFixed(2)),
      cache_invalidations: agg.cacheInvalidations,
      avg_delivery_time_ms: Number(avgDeliveryMs.toFixed(2)),
      bytes_served_from_cache: agg.bytesServedFromCache,
      bytes_retrieved_from_r2: agg.bytesRetrievedFromR2,
      app_cache_entries: entryCount,
      app_cache_bytes: entryBytes,
      app_cache_max_bytes: this.config.maxBytes,
      cache_errors: agg.cacheErrors,
    }
  }
}

const globalForImageCache = globalThis as unknown as {
  __denivapxImageCache?: ImageDeliveryCache
}

export function getImageDeliveryCache(): ImageDeliveryCache {
  if (!globalForImageCache.__denivapxImageCache) {
    globalForImageCache.__denivapxImageCache = new ImageDeliveryCache()
  }
  return globalForImageCache.__denivapxImageCache
}
