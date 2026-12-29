import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { NextRequest, NextResponse } from 'next/server'

import { getImageDeliveryCache } from './image-cache'

export type UserRole = 'admin' | 'organization'
export type DvxStorageDriver = 'DVX_OBJECT_STORE' | 'DVX_LOCAL_FS'
export type DvxErrorCode = 'DVX_QUOTA_EXCEEDED' | 'DVX_SPEND_CAP_REACHED' | 'DVX_ORIGIN_FORBIDDEN'
export type WriteOpKind = 'upload' | 'multipart_init' | 'multipart_part' | 'multipart_complete' | 'copy' | 'list'
export type ReadOpKind = 'fetch' | 'head' | 'transform_origin_read'
export type CacheMode = 'immutable' | 'revalidate'
export type WebhookEventType = 'image.uploaded' | 'image.deleted' | 'storage.threshold_reached' | 'workspace.updated'

export type UserRecord = {
  id: string
  email: string
  name: string
  passwordHash: string
  role: UserRole
  createdAt: string
}

export type SessionRecord = {
  id: string
  userId: string
  createdAt: string
}

export type WorkspacePolicy = {
  filename_strategy: 'title' | 'id'
  max_upload_bytes: number
  storage_limit_bytes: number
  monthly_write_ops_limit: number
  monthly_read_ops_limit: number
  monthly_spend_cap_usd: number
  // Image optimization
  auto_convert_format: 'original' | 'webp' | 'avif' | 'jpeg' | 'png'
  compression_quality: number
  lossless: boolean
  max_width: number
  max_height: number
  strip_exif: boolean
  generate_variants: boolean
  // Delivery, caching & security
  custom_domain: string | null
  allowed_origins: string[]
  enforce_origin_allowlist: boolean
  require_signed_urls: boolean
  url_ttl_seconds: number
  cache_control_ttl_seconds: number
  cache_mode?: CacheMode
  // Storage & lifecycle
  storage_driver: DvxStorageDriver
  object_store_endpoint: string | null
  object_store_bucket: string | null
  object_store_region: string | null
  object_store_access_key_hash: string | null
  object_store_secret_hash: string | null
  retention_days: number | null
  capacity_policy: 'block' | 'prune_oldest'
  alert_threshold_pct: number
  webhook_url: string | null
  webhook_secret: string | null
  webhook_events: WebhookEventType[]
}

export type OrganizationRecord = WorkspacePolicy & {
  id: string
  owner_user_id: string
  name: string
  slug: string
  avatar_color: string
  status: string
  created_at: string
}

export type ApiKeyRecord = {
  id: string
  organization_id: string
  name: string
  key_hash: string
  prefix: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
}

export type StoredImageVariant = {
  name: 'thumb' | 'medium'
  object_key?: string
  width: number
  height: number
  size_bytes: number
  content_type: string
  data: Uint8Array
}

export type StoredImageRecord = {
  id: string
  organization_id: string
  object_key?: string
  filename: string
  original_filename?: string
  original_content_type?: string
  title: string | null
  description: string | null
  size_bytes: number
  original_size_bytes: number
  width: number
  height: number
  exif_stripped: boolean
  content_type: string
  etag: string
  version?: string
  cache_mode?: CacheMode
  cache_control?: string
  created_at: string
  data: Uint8Array
  sourceData?: Uint8Array
  variants: StoredImageVariant[]
}

export type RequestEventRecord = {
  id: number
  organization_id: string | null
  method: string
  route: string
  status_code: number
  duration_ms: number
  created_at: string
}

export type MonthlyMeteringRecord = {
  billing_month: string
  byte_seconds_accumulated: number
  last_metered_at: number
  write_ops: Record<WriteOpKind, number>
  read_ops: Record<ReadOpKind, number>
  edge_cache_hits: number
  egress_bytes_unmetered?: number
  threshold_alert_sent: boolean
}

export type AuditLogRecord = {
  id: string
  organization_id: string
  actor_id: string
  actor_email: string
  actor_role: UserRole
  action: string
  summary: string
  metadata: Record<string, unknown>
  created_at: string
}

export type WebhookDeliveryRecord = {
  id: string
  organization_id: string
  event: WebhookEventType
  target_url: string
  status: 'delivered' | 'failed' | 'blocked'
  status_code: number | null
  created_at: string
}

export type DenivapxStore = {
  users: Map<string, UserRecord>
  usersByEmail: Map<string, string>
  sessions: Map<string, SessionRecord>
  organizations: Map<string, OrganizationRecord>
  apiKeys: Map<string, ApiKeyRecord>
  images: Map<string, StoredImageRecord>
  requestEvents: RequestEventRecord[]
  metering: Map<string, MonthlyMeteringRecord>
  auditLogs: AuditLogRecord[]
  webhookDeliveries: WebhookDeliveryRecord[]
  signingSecret: string
  nextEventId: number
  lastHydratedMtimeMs?: number
}

type PersistedImageMeta = Omit<StoredImageRecord, 'data' | 'sourceData' | 'variants'> & {
  variants: Array<Omit<StoredImageVariant, 'data'>>
}

type PersistedStorePayload = {
  users: Array<[string, UserRecord]>
  usersByEmail: Array<[string, string]>
  sessions: Array<[string, SessionRecord]>
  organizations: Array<[string, OrganizationRecord]>
  apiKeys: Array<[string, ApiKeyRecord]>
  images: Array<[string, PersistedImageMeta]>
  requestEvents: RequestEventRecord[]
  metering: Array<[string, MonthlyMeteringRecord]>
  auditLogs: AuditLogRecord[]
  webhookDeliveries: WebhookDeliveryRecord[]
  signingSecret: string
  nextEventId: number
}

const globalForStore = globalThis as unknown as {
  __denivapxStore?: DenivapxStore
  __denivapxDataDir?: string
}

function resolveDataDir(): string {
  if (globalForStore.__denivapxDataDir) return globalForStore.__denivapxDataDir
  const candidates = [
    process.env.DVX_DATA_DIR?.trim(),
    path.join(process.cwd(), '.dvx-data'),
    path.join(os.tmpdir(), 'dvx-data'),
  ].filter((item): item is string => Boolean(item))

  for (const dir of candidates) {
    try {
      fs.mkdirSync(path.join(dir, 'blobs'), { recursive: true })
      const probe = path.join(dir, '.write-check')
      fs.writeFileSync(probe, 'ok')
      fs.unlinkSync(probe)
      globalForStore.__denivapxDataDir = dir
      return dir
    } catch {
      // Try next candidate
    }
  }
  const fallback = path.join(os.tmpdir(), 'dvx-data')
  globalForStore.__denivapxDataDir = fallback
  return fallback
}

function storeFilePath(): string {
  return path.join(resolveDataDir(), 'store.json')
}

function imageBlobDir(imageId: string): string {
  const safeId = imageId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(resolveDataDir(), 'blobs', safeId)
}

function readBlobSafe(filePath: string): Uint8Array | undefined {
  try {
    if (fs.existsSync(filePath)) {
      return new Uint8Array(fs.readFileSync(filePath))
    }
  } catch {
    // Ignore missing blob
  }
  return undefined
}

export function writeImageBlobs(image: StoredImageRecord) {
  try {
    const dir = imageBlobDir(image.id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'original'), image.data)
    if (image.sourceData && image.sourceData.byteLength > 0) {
      fs.writeFileSync(path.join(dir, 'source'), image.sourceData)
    }
    for (const variant of image.variants) {
      fs.writeFileSync(path.join(dir, variant.name), variant.data)
    }
  } catch {
    // Ignore disk write failure in read-only environments
  }
}

export function deleteImageBlobs(imageId: string) {
  try {
    fs.rmSync(imageBlobDir(imageId), { recursive: true, force: true })
  } catch {
    // Ignore cleanup errors
  }
}

export function getImageDeliveryBytes(image: StoredImageRecord, variantName?: 'thumb' | 'medium' | null): Uint8Array {
  if (variantName) {
    const variant = image.variants.find((v) => v.name === variantName)
    if (!variant) return new Uint8Array(0)
    if (variant.data && variant.data.byteLength > 0) return variant.data
    const loaded = readBlobSafe(path.join(imageBlobDir(image.id), variantName))
    if (loaded) {
      variant.data = loaded
      return loaded
    }
    return new Uint8Array(0)
  }
  if (image.data && image.data.byteLength > 0) return image.data
  const loaded = readBlobSafe(path.join(imageBlobDir(image.id), 'original'))
  if (loaded) {
    image.data = loaded
    return loaded
  }
  return new Uint8Array(0)
}

export function getImageSourceBytes(image: StoredImageRecord): Uint8Array {
  if (image.sourceData && image.sourceData.byteLength > 0) return image.sourceData
  const fromDisk = readBlobSafe(path.join(imageBlobDir(image.id), 'source'))
  if (fromDisk && fromDisk.byteLength > 0) {
    image.sourceData = fromDisk
    return fromDisk
  }
  return getImageDeliveryBytes(image, null)
}

function hydrateStoreFromDisk(target: DenivapxStore) {
  const filePath = storeFilePath()
  try {
    if (!fs.existsSync(filePath)) return
    const stat = fs.statSync(filePath)
    if (target.lastHydratedMtimeMs !== undefined && stat.mtimeMs <= target.lastHydratedMtimeMs) {
      return
    }
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw) as PersistedStorePayload
    target.users = new Map(parsed.users || [])
    target.usersByEmail = new Map(parsed.usersByEmail || [])
    target.sessions = new Map(parsed.sessions || [])
    target.organizations = new Map(
      (parsed.organizations || []).map(([id, org]) => [id, { ...defaultWorkspacePolicy(), ...org }]),
    )
    target.apiKeys = new Map(parsed.apiKeys || [])

    const existingImages = target.images
    const nextImages = new Map<string, StoredImageRecord>()
    for (const [id, meta] of parsed.images || []) {
      const prev = existingImages.get(id)
      const data =
        (prev?.data && prev.data.byteLength > 0 ? prev.data : undefined) ??
        readBlobSafe(path.join(imageBlobDir(id), 'original')) ??
        new Uint8Array(0)
      const sourceData =
        (prev?.sourceData && prev.sourceData.byteLength > 0 ? prev.sourceData : undefined) ??
        readBlobSafe(path.join(imageBlobDir(id), 'source'))
      const variants: StoredImageVariant[] = (meta.variants || []).map((v) => {
        const prevVar = prev?.variants.find((pv) => pv.name === v.name)
        const vData =
          (prevVar?.data && prevVar.data.byteLength > 0 ? prevVar.data : undefined) ??
          readBlobSafe(path.join(imageBlobDir(id), v.name)) ??
          new Uint8Array(0)
        return { ...v, data: vData }
      })
      nextImages.set(id, {
        ...meta,
        data,
        sourceData,
        variants,
      })
    }
    target.images = nextImages
    target.requestEvents = parsed.requestEvents || []
    target.metering = new Map(parsed.metering || [])
    target.auditLogs = parsed.auditLogs || []
    target.webhookDeliveries = parsed.webhookDeliveries || []
    if (parsed.signingSecret) target.signingSecret = parsed.signingSecret
    if (typeof parsed.nextEventId === 'number') target.nextEventId = parsed.nextEventId
    target.lastHydratedMtimeMs = stat.mtimeMs
  } catch {
    // Keep existing in-memory store if disk payload is absent/corrupt
  }
}

export function saveStoreState() {
  const store = globalForStore.__denivapxStore
  if (!store) return
  const filePath = storeFilePath()
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const payload: PersistedStorePayload = {
      users: Array.from(store.users.entries()),
      usersByEmail: Array.from(store.usersByEmail.entries()),
      sessions: Array.from(store.sessions.entries()),
      organizations: Array.from(store.organizations.entries()),
      apiKeys: Array.from(store.apiKeys.entries()),
      images: Array.from(store.images.entries()).map(([id, img]) => [
        id,
        {
          id: img.id,
          organization_id: img.organization_id,
          filename: img.filename,
          original_filename: img.original_filename,
          original_content_type: img.original_content_type,
          title: img.title,
          description: img.description,
          size_bytes: img.size_bytes,
          original_size_bytes: img.original_size_bytes,
          width: img.width,
          height: img.height,
          exif_stripped: img.exif_stripped,
          content_type: img.content_type,
          etag: img.etag,
          version: img.version,
          created_at: img.created_at,
          variants: img.variants.map((v) => ({
            name: v.name,
            width: v.width,
            height: v.height,
            size_bytes: v.size_bytes,
            content_type: v.content_type,
          })),
        },
      ]),
      requestEvents: store.requestEvents,
      metering: Array.from(store.metering.entries()),
      auditLogs: store.auditLogs,
      webhookDeliveries: store.webhookDeliveries,
      signingSecret: store.signingSecret,
      nextEventId: store.nextEventId,
    }
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8')
    fs.renameSync(tmpPath, filePath)
    store.lastHydratedMtimeMs = fs.statSync(filePath).mtimeMs
  } catch {
    // Ignore disk write failures in read-only environments
  }
}

export function getStore(): DenivapxStore {
  if (!globalForStore.__denivapxStore) {
    globalForStore.__denivapxStore = {
      users: new Map(),
      usersByEmail: new Map(),
      sessions: new Map(),
      organizations: new Map(),
      apiKeys: new Map(),
      images: new Map(),
      requestEvents: [],
      metering: new Map(),
      auditLogs: [],
      webhookDeliveries: [],
      signingSecret: process.env.DVX_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex'),
      nextEventId: 1,
    }
  }
  hydrateStoreFromDisk(globalForStore.__denivapxStore)
  return globalForStore.__denivapxStore
}

export const SESSION_COOKIE_NAME = 'denivapx_session'

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  const num = Number(raw)
  return Number.isFinite(num) && num >= 0 ? num : fallback
}

export function getConfig() {
  const maxUploadRaw = Number(process.env.MAX_UPLOAD_BYTES)
  const maxBulkRaw = Number(process.env.MAX_BULK_UPLOAD_FILES)
  const allowedRaw = process.env.ALLOWED_EXTENSIONS || 'jpg,jpeg,png,gif,webp,avif'
  const allowedExtensions = allowedRaw
    .split(',')
    .map((item) => item.trim().toLowerCase().replace(/^\./, ''))
    .filter(Boolean)

  const driverEnv = (process.env.DVX_STORAGE_DRIVER || 'DVX_OBJECT_STORE')?.trim()?.toUpperCase()
  const storageDriver: DvxStorageDriver = driverEnv === 'DVX_LOCAL_FS' ? 'DVX_LOCAL_FS' : 'DVX_OBJECT_STORE'

  return {
    platformAdminEmail: (process.env.PLATFORM_ADMIN_EMAIL || 'fokundem653@gmail.com').trim().toLowerCase(),
    maxUploadBytes: Number.isFinite(maxUploadRaw) && maxUploadRaw > 0 ? maxUploadRaw : 10 * 1024 * 1024,
    maxBulkUploadFiles: Number.isFinite(maxBulkRaw) && maxBulkRaw > 0 ? maxBulkRaw : 20,
    allowedExtensions: allowedExtensions.length > 0 ? allowedExtensions : ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'],
    baseUrl: (process.env.DENIVAPX_BASE_URL || '').trim().replace(/\/+$/, ''),
    cdnBaseUrl: (process.env.DVX_CDN_BASE_URL || process.env.DENIVAPX_CDN_BASE_URL || '').trim().replace(/\/+$/, ''),
    edgeTelemetrySecret: (process.env.DVX_EDGE_TELEMETRY_SECRET || '').trim(),
    storageDriver,
    rateCard: {
      storage_gb_month_usd: parsePositiveNumber(process.env.DVX_OVERAGE_RATE_STORAGE_GB_MONTH, 0.015),
      write_ops_per_1m_usd: parsePositiveNumber(process.env.DVX_OVERAGE_RATE_WRITE_OPS_PER_1M, 4.5),
      read_ops_per_1m_usd: parsePositiveNumber(process.env.DVX_OVERAGE_RATE_READ_OPS_PER_1M, 0.36),
      egress_usd: 0,
      delete_ops_usd: 0,
    },
  }
}

export function defaultWorkspacePolicy(): WorkspacePolicy {
  const config = getConfig()
  return {
    filename_strategy: 'title',
    max_upload_bytes: config.maxUploadBytes,
    storage_limit_bytes: 5 * 1024 ** 3,
    monthly_write_ops_limit: 1_000_000,
    monthly_read_ops_limit: 10_000_000,
    monthly_spend_cap_usd: 25,
    auto_convert_format: 'webp',
    compression_quality: 82,
    lossless: false,
    max_width: 4000,
    max_height: 4000,
    strip_exif: true,
    generate_variants: true,
    custom_domain: null,
    allowed_origins: [],
    enforce_origin_allowlist: false,
    require_signed_urls: false,
    url_ttl_seconds: 3600,
    cache_control_ttl_seconds: 31_536_000,
    cache_mode: 'immutable',
    storage_driver: config.storageDriver,
    object_store_endpoint: null,
    object_store_bucket: null,
    object_store_region: null,
    object_store_access_key_hash: null,
    object_store_secret_hash: null,
    retention_days: null,
    capacity_policy: 'block',
    alert_threshold_pct: 80,
    webhook_url: null,
    webhook_secret: null,
    webhook_events: ['image.uploaded', 'image.deleted', 'storage.threshold_reached'],
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, expectedHex] = parts
  if (!salt || !expectedHex) return false
  const derived = crypto.scryptSync(password, salt, 64)
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return crypto.timingSafeEqual(derived, expected)
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace'
}

export function getRequestOrigin(request: NextRequest): string {
  const config = getConfig()
  if (config.baseUrl) return config.baseUrl
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  if (forwardedHost) {
    return `${forwardedProto || 'https'}://${forwardedHost}`
  }
  const host = request.headers.get('host')
  if (host) {
    const proto = request.nextUrl.protocol.replace(':', '') || 'http'
    return `${proto}://${host}`
  }
  return request.nextUrl.origin
}

export function verifySameOrigin(request: NextRequest): boolean {
  const originHeader = request.headers.get('origin')
  if (!originHeader) return true
  let parsedOrigin: URL
  try {
    parsedOrigin = new URL(originHeader)
  } catch {
    return false
  }
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0]?.trim()
  if (host && parsedOrigin.host === host) return true
  const allowedFrontend = (process.env.FRONTEND_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  return allowedFrontend.includes(parsedOrigin.origin)
}

export function validateExternalHttpUrl(
  rawUrl: string,
  options: { requireHttps?: boolean; allowCustomDomainPath?: boolean } = {},
): { ok: true; url: string } | { ok: false; detail: string } {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return { ok: false, detail: 'URL must be a valid http(s) address' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, detail: 'URL scheme must be http or https' }
  }
  if (options.requireHttps && parsed.protocol !== 'https:') {
    return { ok: false, detail: 'URL must use https://' }
  }
  const host = parsed.hostname.toLowerCase()
  const isPrivateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^fc00:/i.test(host) ||
    /^fd/i.test(host) ||
    /^fe80:/i.test(host)

  if (isPrivateHost) {
    return { ok: false, detail: 'Private, loopback, and link-local hosts are not permitted' }
  }
  const normalized = options.allowCustomDomainPath
    ? parsed.origin + parsed.pathname.replace(/\/+$/, '')
    : parsed.toString()
  return { ok: true, url: normalized }
}

export function setSessionCookie(request: NextRequest, response: NextResponse, sessionId: string) {
  const proto = request.headers.get('x-forwarded-proto') || request.nextUrl.protocol
  const isHttps = proto.includes('https')
  if (isHttps) {
    response.headers.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}; Path=/; Max-Age=${60 * 60 * 24 * 7}; HttpOnly; Secure; SameSite=None; Partitioned`,
    )
  } else {
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: sessionId,
      httpOnly: true,
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
      sameSite: 'lax',
      secure: false,
    })
  }
}

export function clearSessionCookie(request: NextRequest, response: NextResponse) {
  const proto = request.headers.get('x-forwarded-proto') || request.nextUrl.protocol
  const isHttps = proto.includes('https')
  if (isHttps) {
    response.headers.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
    )
  } else {
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: '',
      httpOnly: true,
      path: '/',
      maxAge: 0,
      sameSite: 'lax',
      secure: false,
    })
  }
}

export function getAuthenticatedUser(request: NextRequest): { id: string; email: string; name: string; role: UserRole } | null {
  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value
  if (!sessionId) return null
  const store = getStore()
  const session = store.sessions.get(sessionId)
  if (!session) return null
  const user = store.users.get(session.userId)
  if (!user) return null
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  }
}

export function createApiKeyRecord(organizationId: string, name: string): { record: ApiKeyRecord; secret: string } {
  const store = getStore()
  const secret = `dvx_live_${crypto.randomBytes(24).toString('base64url')}`
  const record: ApiKeyRecord = {
    id: crypto.randomUUID(),
    organization_id: organizationId,
    name,
    key_hash: sha256Hex(secret),
    prefix: secret.slice(0, 16),
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
  }
  store.apiKeys.set(record.id, record)
  saveStoreState()
  return { record, secret }
}

export function requireApiKey(request: NextRequest):
  | { ok: true; organizationId: string; keyId: string }
  | { ok: false; status: number; detail: string } {
  const auth = request.headers.get('authorization')
  if (!auth || !auth.toLowerCase().startsWith('bearer ')) {
    return { ok: false, status: 401, detail: 'Bearer token required' }
  }
  const token = auth.slice(7).trim()
  if (!token) {
    return { ok: false, status: 401, detail: 'Invalid API key' }
  }
  const tokenHash = sha256Hex(token)
  const store = getStore()
  for (const record of store.apiKeys.values()) {
    if (record.key_hash === tokenHash && record.revoked_at === null) {
      const org = store.organizations.get(record.organization_id)
      if (!org || org.status !== 'active') {
        return { ok: false, status: 403, detail: 'Organization is not active' }
      }
      record.last_used_at = new Date().toISOString()
      saveStoreState()
      return { ok: true, organizationId: record.organization_id, keyId: record.id }
    }
  }
  return { ok: false, status: 401, detail: 'Invalid API key' }
}

export function recordRequestEvent(
  organizationId: string | null,
  method: string,
  route: string,
  statusCode: number,
  durationMs: number,
) {
  if (!organizationId || organizationId === 'default') return
  const store = getStore()
  store.requestEvents.unshift({
    id: store.nextEventId++,
    organization_id: organizationId,
    method,
    route,
    status_code: statusCode,
    duration_ms: Math.max(0, Math.round(durationMs)),
    created_at: new Date().toISOString(),
  })
  if (store.requestEvents.length > 500) {
    store.requestEvents.length = 500
  }
  saveStoreState()
}

export function appendAuditLog(
  organizationId: string,
  actor: { id: string; email: string; role: UserRole },
  action: string,
  summary: string,
  metadata: Record<string, unknown> = {},
) {
  const store = getStore()
  store.auditLogs.unshift({
    id: `aud_${crypto.randomUUID()}`,
    organization_id: organizationId,
    actor_id: actor.id,
    actor_email: actor.email,
    actor_role: actor.role,
    action,
    summary,
    metadata,
    created_at: new Date().toISOString(),
  })
  if (store.auditLogs.length > 1000) {
    store.auditLogs.length = 1000
  }
  saveStoreState()
}

export async function dispatchWebhook(
  organization: OrganizationRecord,
  event: WebhookEventType,
  payload: Record<string, unknown>,
) {
  if (!organization.webhook_url || !organization.webhook_events.includes(event)) return
  const validation = validateExternalHttpUrl(organization.webhook_url)
  const store = getStore()
  const deliveryBase = {
    id: `wh_${crypto.randomUUID()}`,
    organization_id: organization.id,
    event,
    target_url: organization.webhook_url,
    created_at: new Date().toISOString(),
  }

  if (!validation.ok) {
    store.webhookDeliveries.unshift({ ...deliveryBase, status: 'blocked', status_code: null })
    saveStoreState()
    return
  }

  const body = JSON.stringify({
    event,
    organization_id: organization.id,
    timestamp: new Date().toISOString(),
    data: payload,
  })
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Denivapx-Control-Plane/1.0',
    'X-DVX-Event': event,
  }
  if (organization.webhook_secret) {
    const signature = crypto.createHmac('sha256', organization.webhook_secret).update(body).digest('hex')
    headers['X-DVX-Signature'] = `sha256=${signature}`
  }

  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 3000)
    const res = await fetch(validation.url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    })
    clearTimeout(timeout)
    store.webhookDeliveries.unshift({
      ...deliveryBase,
      status: res.ok ? 'delivered' : 'failed',
      status_code: res.status,
    })
  } catch {
    store.webhookDeliveries.unshift({
      ...deliveryBase,
      status: 'failed',
      status_code: null,
    })
  }
  if (store.webhookDeliveries.length > 200) {
    store.webhookDeliveries.length = 200
  }
  saveStoreState()
}

export function currentBillingMonth(now = new Date()): string {
  const year = now.getUTCFullYear()
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

function secondsInMonth(billingMonth: string): number {
  const [yearStr, monthStr] = billingMonth.split('-')
  const year = Number(yearStr) || new Date().getUTCFullYear()
  const month = Number(monthStr) || new Date().getUTCMonth() + 1
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return days * 86_400
}

export function imageTotalBytes(image: StoredImageRecord): number {
  return image.size_bytes + image.variants.reduce((sum, v) => sum + v.size_bytes, 0)
}

export function organizationUsedBytes(organizationId: string): number {
  const store = getStore()
  let total = 0
  for (const image of store.images.values()) {
    if (image.organization_id === organizationId) {
      total += imageTotalBytes(image)
    }
  }
  return total
}

function getOrCreateMeteringRecord(organizationId: string, nowMs = Date.now()): MonthlyMeteringRecord {
  const store = getStore()
  const month = currentBillingMonth(new Date(nowMs))
  const key = `${organizationId}:${month}`
  let record = store.metering.get(key)
  if (!record) {
    record = {
      billing_month: month,
      byte_seconds_accumulated: 0,
      last_metered_at: nowMs,
      write_ops: {
        upload: 0,
        multipart_init: 0,
        multipart_part: 0,
        multipart_complete: 0,
        copy: 0,
        list: 0,
      },
      read_ops: {
        fetch: 0,
        head: 0,
        transform_origin_read: 0,
      },
      edge_cache_hits: 0,
      threshold_alert_sent: false,
    }
    store.metering.set(key, record)
  }
  return record
}

export function syncStorageTimeWeight(organizationId: string, nowMs = Date.now()): MonthlyMeteringRecord {
  const record = getOrCreateMeteringRecord(organizationId, nowMs)
  const elapsedSeconds = Math.max(0, (nowMs - record.last_metered_at) / 1000)
  if (elapsedSeconds > 0) {
    const currentBytes = organizationUsedBytes(organizationId)
    record.byte_seconds_accumulated += currentBytes * elapsedSeconds
    record.last_metered_at = nowMs
  }
  return record
}

export function incrementWriteOp(organizationId: string, kind: WriteOpKind, count = 1) {
  const record = syncStorageTimeWeight(organizationId)
  record.write_ops[kind] = (record.write_ops[kind] || 0) + count
  saveStoreState()
}

export function incrementReadOp(organizationId: string, kind: ReadOpKind, count = 1) {
  const record = syncStorageTimeWeight(organizationId)
  record.read_ops[kind] = (record.read_ops[kind] || 0) + count
  saveStoreState()
}

export function incrementEdgeCacheHit(organizationId: string, count = 1, bytes = 0) {
  const record = getOrCreateMeteringRecord(organizationId)
  record.edge_cache_hits += Math.max(0, Math.round(count))
  record.egress_bytes_unmetered = (record.egress_bytes_unmetered || 0) + Math.max(0, Math.round(bytes))
  saveStoreState()
}

export function addUnmeteredEgress(organizationId: string, bytes: number) {
  if (!bytes || bytes <= 0) return
  const record = getOrCreateMeteringRecord(organizationId)
  record.egress_bytes_unmetered = (record.egress_bytes_unmetered || 0) + Math.round(bytes)
}

export function computeOrganizationMetering(org: OrganizationRecord) {
  const nowMs = Date.now()
  const record = syncStorageTimeWeight(org.id, nowMs)
  const config = getConfig()
  const monthSec = secondsInMonth(record.billing_month)
  const gbBytes = 1024 ** 3
  const currentBytes = organizationUsedBytes(org.id)
  const storageGbMonths = record.byte_seconds_accumulated / (gbBytes * monthSec)

  const monthStart = Date.UTC(
    Number(record.billing_month.slice(0, 4)),
    Number(record.billing_month.slice(5, 7)) - 1,
    1,
  )
  const remainingMonthSec = Math.max(0, monthSec - (nowMs - monthStart) / 1000)
  const projectedStorageGbMonths =
    (record.byte_seconds_accumulated + currentBytes * remainingMonthSec) / (gbBytes * monthSec)

  const totalWriteOps = Object.values(record.write_ops).reduce((sum, n) => sum + n, 0)
  const totalReadOps = Object.values(record.read_ops).reduce((sum, n) => sum + n, 0)

  const allocatedStorageGb = org.storage_limit_bytes / gbBytes
  const billableStorageOverageGbMonths = Math.max(0, storageGbMonths - allocatedStorageGb)
  const billableWriteOverage = Math.max(0, totalWriteOps - org.monthly_write_ops_limit)
  const billableReadOverage = Math.max(0, totalReadOps - org.monthly_read_ops_limit)

  const storageOverageUsd = billableStorageOverageGbMonths * config.rateCard.storage_gb_month_usd
  const writeOverageUsd = (billableWriteOverage / 1_000_000) * config.rateCard.write_ops_per_1m_usd
  const readOverageUsd = (billableReadOverage / 1_000_000) * config.rateCard.read_ops_per_1m_usd
  const estimatedMonthlyCostUsd = storageOverageUsd + writeOverageUsd + readOverageUsd

  const storageUtilizationPct = org.storage_limit_bytes > 0 ? (currentBytes / org.storage_limit_bytes) * 100 : 0

  const cacheStats = getImageDeliveryCache().getStats(org.id)

  return {
    billing_month: record.billing_month,
    storage_gb_months: Number(storageGbMonths.toFixed(6)),
    projected_storage_gb_months: Number(projectedStorageGbMonths.toFixed(6)),
    allocated_storage_gb: Number(allocatedStorageGb.toFixed(2)),
    storage_used_bytes: currentBytes,
    storage_utilization_pct: Number(storageUtilizationPct.toFixed(2)),
    write_ops_total: totalWriteOps,
    write_ops_limit: org.monthly_write_ops_limit,
    write_ops_breakdown: { ...record.write_ops },
    read_ops_total: totalReadOps,
    read_ops_limit: org.monthly_read_ops_limit,
    read_ops_breakdown: { ...record.read_ops },
    edge_cache_hits: record.edge_cache_hits + cacheStats.app_cache_hits,
    edge_cache_hit_ratio_pct: cacheStats.cache_hit_ratio,
    egress_bytes_unmetered: record.egress_bytes_unmetered || 0,
    cache_stats: cacheStats,
    rate_card: config.rateCard,
    estimated_cost: {
      storage_overage_usd: Number(storageOverageUsd.toFixed(4)),
      write_ops_overage_usd: Number(writeOverageUsd.toFixed(4)),
      read_ops_overage_usd: Number(readOverageUsd.toFixed(4)),
      egress_usd: 0,
      delete_ops_usd: 0,
      total_usd: Number(estimatedMonthlyCostUsd.toFixed(4)),
      spend_cap_usd: org.monthly_spend_cap_usd,
    },
  }
}

export function applyRetentionSweep(org: OrganizationRecord): number {
  if (!org.retention_days || org.retention_days <= 0) return 0
  const store = getStore()
  const cache = getImageDeliveryCache()
  const cutoff = Date.now() - org.retention_days * 86_400_000
  let pruned = 0
  syncStorageTimeWeight(org.id)
  for (const [id, img] of store.images.entries()) {
    if (img.organization_id === org.id && Date.parse(img.created_at) < cutoff) {
      store.images.delete(id)
      deleteImageBlobs(id)
      cache.invalidateImage(org.id, id)
      pruned += 1
    }
  }
  if (pruned > 0) saveStoreState()
  return pruned
}

export function checkWriteBudgetAndQuota(
  org: OrganizationRecord,
  incomingBytes: number,
  incomingWriteOps = 1,
):
  | { ok: true; prunedCount: number; thresholdReached: boolean }
  | { ok: false; status: number; code: DvxErrorCode; detail: string } {
  const store = getStore()
  const metering = computeOrganizationMetering(org)

  if (org.monthly_spend_cap_usd >= 0 && metering.estimated_cost.total_usd > org.monthly_spend_cap_usd) {
    return {
      ok: false,
      status: 402,
      code: 'DVX_SPEND_CAP_REACHED',
      detail: `Monthly spend cap ($${org.monthly_spend_cap_usd.toFixed(2)}) reached for this workspace.`,
    }
  }

  if (
    org.monthly_spend_cap_usd === 0 &&
    metering.write_ops_total + incomingWriteOps > org.monthly_write_ops_limit
  ) {
    return {
      ok: false,
      status: 429,
      code: 'DVX_SPEND_CAP_REACHED',
      detail: 'Monthly Class A write operations limit reached under $0.00 spend cap.',
    }
  }

  let prunedCount = applyRetentionSweep(org)
  let currentBytes = organizationUsedBytes(org.id)

  if (currentBytes + incomingBytes > org.storage_limit_bytes) {
    if (org.capacity_policy === 'prune_oldest' && incomingBytes <= org.storage_limit_bytes) {
      const candidates = Array.from(store.images.values())
        .filter((img) => img.organization_id === org.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
      const cache = getImageDeliveryCache()
      for (const candidate of candidates) {
        if (currentBytes + incomingBytes <= org.storage_limit_bytes) break
        const freed = imageTotalBytes(candidate)
        store.images.delete(candidate.id)
        deleteImageBlobs(candidate.id)
        cache.invalidateImage(org.id, candidate.id)
        currentBytes -= freed
        prunedCount += 1
      }
      if (prunedCount > 0) saveStoreState()
    }
    if (currentBytes + incomingBytes > org.storage_limit_bytes) {
      return {
        ok: false,
        status: 413,
        code: 'DVX_QUOTA_EXCEEDED',
        detail: 'Organization storage quota exceeded (DVX_QUOTA_EXCEEDED).',
      }
    }
  }

  const nextUtilization = org.storage_limit_bytes > 0 ? ((currentBytes + incomingBytes) / org.storage_limit_bytes) * 100 : 0
  const meterRecord = getOrCreateMeteringRecord(org.id)
  let thresholdReached = false
  if (nextUtilization >= org.alert_threshold_pct && !meterRecord.threshold_alert_sent) {
    meterRecord.threshold_alert_sent = true
    thresholdReached = true
    saveStoreState()
  }

  return { ok: true, prunedCount, thresholdReached }
}

export function signDeliveryParams(imageId: string, variant: string | null, ttlSeconds: number): { exp: number; sig: string } {
  const store = getStore()
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds)
  const payload = `${imageId}:${variant || 'original'}:${exp}`
  const sig = crypto.createHmac('sha256', store.signingSecret).update(payload).digest('base64url')
  return { exp, sig }
}

export function verifyDeliverySignature(imageId: string, variant: string | null, expStr: string | null, sig: string | null): boolean {
  if (!expStr || !sig) return false
  const exp = Number(expStr)
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false
  const store = getStore()
  const payload = `${imageId}:${variant || 'original'}:${exp}`
  const expected = crypto.createHmac('sha256', store.signingSecret).update(payload).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function organizationSummary(org: OrganizationRecord) {
  const store = getStore()
  let imageCount = 0
  let bytesUsed = 0
  for (const image of store.images.values()) {
    if (image.organization_id === org.id) {
      imageCount += 1
      bytesUsed += imageTotalBytes(image)
    }
  }
  let activeKeys = 0
  for (const key of store.apiKeys.values()) {
    if (key.organization_id === org.id && key.revoked_at === null) {
      activeKeys += 1
    }
  }
  const latestEvent = store.requestEvents.find((event) => event.organization_id === org.id)
  const initials =
    (org.name || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      ?.toUpperCase() || 'OR'

  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    initials,
    color: org.avatar_color,
    status: org.status,
    access_key: `${org.id} · ${activeKeys} active`,
    created: org.created_at,
    last_active: latestEvent ? latestEvent.created_at : null,
    image_count: imageCount,
    storage_used_bytes: bytesUsed,
    storage_limit_bytes: org.storage_limit_bytes,
    storage_driver: org.storage_driver,
  }
}

export function getWorkspace(
  user: { id: string; email: string; name: string; role: UserRole },
  organizationId: string | null,
): { organization: OrganizationRecord | null; oneTimeKey: string | null; error?: { status: number; detail: string } } {
  const store = getStore()

  if (user.role === 'admin') {
    if (!organizationId) return { organization: null, oneTimeKey: null }
    const org = store.organizations.get(organizationId)
    if (!org) return { organization: null, oneTimeKey: null, error: { status: 404, detail: 'Organization not found' } }
    return { organization: org, oneTimeKey: null }
  }

  const userOrgs = Array.from(store.organizations.values())
    .filter((org) => org.owner_user_id === user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))

  if (organizationId) {
    const match = userOrgs.find((org) => org.id === organizationId)
    if (!match) return { organization: null, oneTimeKey: null, error: { status: 404, detail: 'Organization not found' } }
    return { organization: match, oneTimeKey: null }
  }

  if (userOrgs.length > 0) {
    return { organization: userOrgs[0]!, oneTimeKey: null }
  }

  const bootstrapId = `org_${sha256Hex(user.id).slice(0, 32)}`
  const existing = store.organizations.get(bootstrapId)
  if (existing) {
    return { organization: existing, oneTimeKey: null }
  }

  const org: OrganizationRecord = {
    ...defaultWorkspacePolicy(),
    id: bootstrapId,
    owner_user_id: user.id,
    name: user.name.trim() || user.email.split('@')[0] || 'Workspace',
    slug: `${slugify(user.name)}-${crypto.randomBytes(6).toString('hex')}`,
    avatar_color: '#d8dedb',
    status: 'active',
    created_at: new Date().toISOString(),
  }
  store.organizations.set(org.id, org)
  const { secret } = createApiKeyRecord(org.id, 'Initial organization key')
  appendAuditLog(
    org.id,
    user,
    'workspace.created',
    `Bootstrapped initial workspace "${org.name}" with ${org.storage_driver}`,
  )
  saveStoreState()
  return { organization: org, oneTimeKey: secret }
}

function extensionFromFilenameOrType(filename: string, contentType: string): string {
  const dot = filename.lastIndexOf('.')
  if (dot > 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
    if (ext) return ext
  }
  const map: Record<string, string> = {
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
  }
  return map[contentType.toLowerCase()] || 'webp'
}

export function buildObjectKey(
  organizationId: string,
  imageId: string,
  versionOrHash: string,
  filename: string,
  contentType: string,
  variantName?: string | null,
): string {
  const hash = versionOrHash.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'v1'
  const ext = extensionFromFilenameOrType(filename, contentType)
  const suffix = variantName ? `_${variantName}` : ''
  return `${organizationId}/${imageId}-${hash}${suffix}.${ext}`
}

export function resolveImageObjectKey(
  image: StoredImageRecord,
  variant?: StoredImageVariant | null,
): string {
  if (variant?.object_key) return variant.object_key
  if (!variant && image.object_key) return image.object_key
  const version = image.version || image.etag.replace(/"/g, '').slice(0, 12) || 'v1'
  return buildObjectKey(
    image.organization_id,
    image.id,
    version,
    image.filename,
    variant ? variant.content_type : image.content_type,
    variant ? variant.name : null,
  )
}

export function findImageByObjectKey(
  rawKey: string,
): { image: StoredImageRecord; variant: StoredImageVariant | null } | null {
  const key = rawKey.replace(/^\/+/, '').trim()
  if (!key) return null
  const store = getStore()
  for (const image of store.images.values()) {
    const primaryKey = resolveImageObjectKey(image, null)
    if (primaryKey === key) return { image, variant: null }
    for (const variant of image.variants || []) {
      const variantKey = resolveImageObjectKey(image, variant)
      if (variantKey === key) return { image, variant }
    }
    const baseWithoutExt = primaryKey.replace(/\.[^.]+$/, '')
    const extMatch = primaryKey.match(/\.[^.]+$/)
    const ext = extMatch ? extMatch[0] : '.webp'
    for (const vName of ['thumb', 'medium'] as const) {
      if (`${baseWithoutExt}_${vName}${ext}` === key) {
        const existing = image.variants?.find((v) => v.name === vName) ?? null
        if (existing) return { image, variant: existing }
        return {
          image,
          variant: {
            name: vName,
            object_key: key,
            width: vName === 'thumb' ? Math.min(image.width || 320, 320) : Math.min(image.width || 800, 800),
            height: image.height || 0,
            size_bytes: 0,
            content_type: image.content_type,
            data: new Uint8Array(),
          },
        }
      }
    }
  }
  return null
}

export function resolveEffectiveCdnBaseUrl(org: OrganizationRecord | undefined): string | null {
  if (org?.custom_domain && org.custom_domain.trim()) {
    return org.custom_domain.trim().replace(/\/+$/, '')
  }
  const config = getConfig()
  if (config.cdnBaseUrl) {
    return config.cdnBaseUrl
  }
  return null
}

export function resolveCacheControl(
  org: OrganizationRecord | undefined,
  mode?: CacheMode,
): string {
  const effectiveMode: CacheMode = mode || org?.cache_mode || 'immutable'
  const ttl = org ? org.cache_control_ttl_seconds : 31_536_000
  if (org?.require_signed_urls) {
    return `private, max-age=${Math.min(ttl, org.url_ttl_seconds)}`
  }
  if (effectiveMode === 'revalidate') {
    return `public, max-age=3600, s-maxage=${Math.max(ttl, 86_400)}`
  }
  return `public, max-age=${ttl}, immutable`
}

export function buildOriginDeliveryUrl(
  org: OrganizationRecord | undefined,
  imageId: string,
  origin: string,
  variant: string | null = null,
  versionTag?: string,
): string {
  const url = new URL(`${origin}/v1/images/${imageId}/file`)
  if (variant) url.searchParams.set('variant', variant)
  if (versionTag) url.searchParams.set('v', versionTag.replace(/"/g, '').slice(0, 12))
  if (org?.require_signed_urls) {
    const { exp, sig } = signDeliveryParams(imageId, variant, org.url_ttl_seconds)
    url.searchParams.set('exp', String(exp))
    url.searchParams.set('sig', sig)
  }
  return url.toString()
}

export function buildCdnDeliveryUrl(
  org: OrganizationRecord | undefined,
  objectKey: string,
  imageId: string,
  variant: string | null = null,
): string | null {
  const cdnBase = resolveEffectiveCdnBaseUrl(org)
  if (!cdnBase) return null
  const url = new URL(`${cdnBase}/${objectKey.replace(/^\/+/, '')}`)
  if (org?.require_signed_urls) {
    const { exp, sig } = signDeliveryParams(imageId, variant, org.url_ttl_seconds)
    url.searchParams.set('exp', String(exp))
    url.searchParams.set('sig', sig)
  }
  return url.toString()
}

export function buildDeliveryUrl(
  org: OrganizationRecord | undefined,
  imageId: string,
  origin: string,
  variant: string | null = null,
  versionTag?: string,
): string {
  const base = org?.custom_domain ? org.custom_domain.replace(/\/+$/, '') : origin
  const url = new URL(`${base}/v1/images/${imageId}/file`)
  if (variant) {
    url.searchParams.set('variant', variant)
  }
  if (versionTag) {
    url.searchParams.set('v', versionTag.replace(/"/g, '').slice(0, 12))
  }
  if (org?.require_signed_urls) {
    const { exp, sig } = signDeliveryParams(imageId, variant, org.url_ttl_seconds)
    url.searchParams.set('exp', String(exp))
    url.searchParams.set('sig', sig)
  }
  return url.toString()
}

export function toImageResponse(image: StoredImageRecord, origin: string, org?: OrganizationRecord) {
  const resolvedOrg = org ?? getStore().organizations.get(image.organization_id)
  const version = image.version || image.etag.replace(/"/g, '').slice(0, 12)
  const savingsPct =
    image.original_size_bytes > 0
      ? Math.max(0, Math.round(((image.original_size_bytes - image.size_bytes) / image.original_size_bytes) * 100))
      : 0

  const variantsEnabled = resolvedOrg ? resolvedOrg.generate_variants : true
  const primaryObjectKey = resolveImageObjectKey(image, null)
  const cacheMode: CacheMode = image.cache_mode || resolvedOrg?.cache_mode || 'immutable'
  const cacheControl = image.cache_control || resolveCacheControl(resolvedOrg, cacheMode)
  const primaryCdnUrl = buildCdnDeliveryUrl(resolvedOrg, primaryObjectKey, image.id, null)
  const primaryOriginUrl = buildOriginDeliveryUrl(resolvedOrg, image.id, origin, null, version)

  const onDemandVariants: Array<{
    name: 'thumb' | 'medium'
    object_key: string
    width: number
    height: number
    size_bytes: number
    content_type: string
    url: string
    cdn_url: string | null
    origin_url: string
  }> = []
  if (variantsEnabled && image.content_type !== 'image/gif' && image.width > 0 && image.height > 0) {
    const targets: Array<{ name: 'thumb' | 'medium'; maxWidth: number }> = [
      { name: 'thumb', maxWidth: 320 },
      { name: 'medium', maxWidth: 800 },
    ]
    for (const target of targets) {
      if (image.width <= target.maxWidth && target.name !== 'thumb') continue
      const vWidth = Math.min(image.width, target.maxWidth)
      const vHeight = Math.max(1, Math.round(image.height * (vWidth / image.width)))
      const varObjectKey = buildObjectKey(
        image.organization_id,
        image.id,
        version,
        image.filename,
        image.content_type,
        target.name,
      )
      const varCdnUrl = buildCdnDeliveryUrl(resolvedOrg, varObjectKey, image.id, target.name)
      const varOriginUrl = buildOriginDeliveryUrl(resolvedOrg, image.id, origin, target.name, version)
      onDemandVariants.push({
        name: target.name,
        object_key: varObjectKey,
        width: vWidth,
        height: vHeight,
        size_bytes: 0,
        content_type: image.content_type,
        url: buildDeliveryUrl(resolvedOrg, image.id, origin, target.name, version),
        cdn_url: varCdnUrl,
        origin_url: varOriginUrl,
      })
    }
  }

  return {
    id: image.id,
    object_key: primaryObjectKey,
    filename: image.filename,
    title: image.title,
    description: image.description,
    content_type: image.content_type,
    size_bytes: image.size_bytes,
    original_size_bytes: image.original_size_bytes,
    savings_pct: savingsPct,
    width: image.width,
    height: image.height,
    exif_stripped: image.exif_stripped,
    etag: image.etag,
    version,
    cache_mode: cacheMode,
    cache_control: cacheControl,
    url: buildDeliveryUrl(resolvedOrg, image.id, origin, null, version),
    cdn_url: primaryCdnUrl,
    origin_url: primaryOriginUrl,
    variants: onDemandVariants,
    created_at: image.created_at,
  }
}

function classifyCdnMode(customDomain: string | null): 'cloudflare_custom_domain' | 'r2_dev_unoptimized' | 'origin_direct' {
  if (!customDomain || !customDomain.trim()) return 'origin_direct'
  try {
    const host = new URL(customDomain.trim()).hostname.toLowerCase()
    if (host === 'r2.dev' || host.endsWith('.r2.dev')) return 'r2_dev_unoptimized'
    return 'cloudflare_custom_domain'
  } catch {
    return 'origin_direct'
  }
}

export function serializeWorkspaceSettings(org: OrganizationRecord) {
  const config = getConfig()
  const resolvedCacheMode: CacheMode = org.cache_mode || 'immutable'
  const effectiveCdnBaseUrl = resolveEffectiveCdnBaseUrl(org)
  return {
    filename_strategy: org.filename_strategy,
    max_upload_bytes: org.max_upload_bytes,
    storage_limit_bytes: org.storage_limit_bytes,
    monthly_write_ops_limit: org.monthly_write_ops_limit,
    monthly_read_ops_limit: org.monthly_read_ops_limit,
    monthly_spend_cap_usd: org.monthly_spend_cap_usd,
    provider: org.storage_driver,
    storage_driver: org.storage_driver,
    allowed_extensions: [...config.allowedExtensions].sort(),
    auto_convert_format: org.auto_convert_format,
    compression_quality: org.compression_quality,
    lossless: org.lossless,
    max_width: org.max_width,
    max_height: org.max_height,
    strip_exif: org.strip_exif,
    generate_variants: org.generate_variants,
    custom_domain: org.custom_domain,
    effective_cdn_base_url: effectiveCdnBaseUrl,
    cdn_env_configured: Boolean(config.cdnBaseUrl),
    cdn_source: org.custom_domain
      ? 'workspace_custom_domain'
      : config.cdnBaseUrl
        ? 'server_env'
        : 'origin_fallback',
    cdn_cache_mode: classifyCdnMode(effectiveCdnBaseUrl),
    allowed_origins: org.allowed_origins,
    enforce_origin_allowlist: org.enforce_origin_allowlist,
    require_signed_urls: org.require_signed_urls,
    url_ttl_seconds: org.url_ttl_seconds,
    cache_control_ttl_seconds: org.cache_control_ttl_seconds,
    cache_mode: resolvedCacheMode,
    effective_cache_control: resolveCacheControl(org, resolvedCacheMode),
    object_store_endpoint: org.object_store_endpoint,
    object_store_bucket: org.object_store_bucket,
    object_store_region: org.object_store_region,
    has_object_store_credentials: Boolean(org.object_store_access_key_hash && org.object_store_secret_hash),
    has_edge_telemetry_secret: Boolean(config.edgeTelemetrySecret),
    retention_days: org.retention_days,
    capacity_policy: org.capacity_policy,
    alert_threshold_pct: org.alert_threshold_pct,
    webhook_url: org.webhook_url,
    has_webhook_secret: Boolean(org.webhook_secret),
    webhook_events: org.webhook_events,
  }
}

export function buildDashboardPayload(
  user: { id: string; email: string; name: string; role: UserRole },
  organizationId: string | null,
  origin: string,
) {
  const store = getStore()
  const config = getConfig()
  const workspaceResult = getWorkspace(user, organizationId)
  if (workspaceResult.error) {
    return { error: workspaceResult.error }
  }

  const selected = workspaceResult.organization
  if (selected) {
    applyRetentionSweep(selected)
  }

  const organizations = Array.from(store.organizations.values())
    .filter((org) => user.role === 'admin' || org.owner_user_id === user.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))

  const summaries = organizations.map(organizationSummary)
  const orgIdSet = new Set(organizations.map((org) => org.id))

  let imageCount = 0
  let storageBytes = 0
  let storageSavedBytes = 0
  let imageRows: StoredImageRecord[] = []
  let keys: ApiKeyRecord[] = []
  let settingsPayload: Record<string, unknown> | null = null
  let meteringPayload: ReturnType<typeof computeOrganizationMetering> | null = null

  if (user.role === 'admin' && selected === null) {
    for (const img of store.images.values()) {
      if (orgIdSet.has(img.organization_id)) {
        imageCount += 1
        storageBytes += imageTotalBytes(img)
        storageSavedBytes += Math.max(0, (img.original_size_bytes || img.size_bytes) - img.size_bytes)
      }
    }
  } else if (selected) {
    const selectedImages = Array.from(store.images.values())
      .filter((img) => img.organization_id === selected.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
    imageCount = selectedImages.length
    storageBytes = selectedImages.reduce((sum, img) => sum + imageTotalBytes(img), 0)
    storageSavedBytes = selectedImages.reduce(
      (sum, img) => sum + Math.max(0, (img.original_size_bytes || img.size_bytes) - img.size_bytes),
      0,
    )
    imageRows = selectedImages.slice(0, 100)
    keys = Array.from(store.apiKeys.values())
      .filter((key) => key.organization_id === selected.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
    settingsPayload = serializeWorkspaceSettings(selected)
    meteringPayload = computeOrganizationMetering(selected)
  }

  const activeApiKeys = selected
    ? keys.filter((k) => k.revoked_at === null).length
    : Array.from(store.apiKeys.values()).filter((k) => orgIdSet.has(k.organization_id) && k.revoked_at === null).length

  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000
  const scopedEvents = store.requestEvents.filter((event) => {
    if (selected) return event.organization_id === selected.id
    if (user.role === 'admin') return event.organization_id !== null && orgIdSet.has(event.organization_id)
    return false
  })

  const requests30d = scopedEvents.filter((event) => Date.parse(event.created_at) >= thirtyDaysAgo).length
  const recentRequests = scopedEvents.slice(0, 8).map((event) => ({
    method: event.method,
    route: event.route,
    status: event.status_code,
    duration_ms: event.duration_ms,
    created_at: event.created_at,
  }))

  const auditLogs = store.auditLogs
    .filter((entry) => (selected ? entry.organization_id === selected.id : orgIdSet.has(entry.organization_id)))
    .slice(0, 50)

  const webhookDeliveries = store.webhookDeliveries
    .filter((delivery) => (selected ? delivery.organization_id === selected.id : orgIdSet.has(delivery.organization_id)))
    .slice(0, 20)

  return {
    data: {
      user,
      organization: selected ? summaries.find((s) => s.id === selected.id) ?? null : null,
      organizations: summaries,
      images: imageRows.map((img) => toImageResponse(img, origin, selected ?? undefined)),
      api_keys: keys.map((key) => ({
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        created_at: key.created_at,
        last_used_at: key.last_used_at,
        revoked: key.revoked_at !== null,
      })),
      settings: settingsPayload,
      storage_provider: selected ? selected.storage_driver : config.storageDriver,
      rate_card: config.rateCard,
      metering: meteringPayload,
      audit_logs: auditLogs,
      webhook_deliveries: webhookDeliveries,
      metrics: {
        image_count: imageCount,
        storage_bytes: storageBytes,
        storage_saved_bytes: storageSavedBytes,
        active_api_keys: activeApiKeys,
        requests_30d: requests30d,
      },
      recent_requests: recentRequests,
      one_time_key: workspaceResult.oneTimeKey,
    },
  }
}

export async function validateUploadFile(
  file: File,
  maxUploadBytes: number,
  allowedExtensions: string[],
): Promise<{ ok: true; filename: string; contentType: string; bytes: Uint8Array } | { ok: false; status: number; detail: string }> {
  const filename = file.name || 'upload'
  const dotIndex = filename.lastIndexOf('.')
  const extension = dotIndex >= 0 ? filename.slice(dotIndex + 1).toLowerCase() : ''
  if (!extension || !allowedExtensions.includes(extension)) {
    return { ok: false, status: 415, detail: 'File extension is not allowed' }
  }
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  if (bytes.byteLength > maxUploadBytes) {
    return { ok: false, status: 413, detail: 'File exceeds the configured size limit' }
  }
  if (bytes.byteLength === 0) {
    return { ok: false, status: 400, detail: 'Uploaded file is empty' }
  }
  return {
    ok: true,
    filename,
    contentType: file.type || 'application/octet-stream',
    bytes,
  }
}
