import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'

import {
  appendAuditLog,
  dispatchWebhook,
  getAuthenticatedUser,
  getConfig,
  getWorkspace,
  organizationUsedBytes,
  recordRequestEvent,
  saveStoreState,
  serializeWorkspaceSettings,
  sha256Hex,
  validateExternalHttpUrl,
  verifySameOrigin,
  type WebhookEventType,
} from '@/lib/server-store'

const VALID_FORMATS = new Set(['original', 'webp', 'avif', 'jpeg', 'png'])
const VALID_WEBHOOK_EVENTS = new Set<WebhookEventType>([
  'image.uploaded',
  'image.deleted',
  'storage.threshold_reached',
  'workspace.updated',
])

export async function PATCH(request: NextRequest) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const organizationId = typeof body.organization_id === 'string' ? body.organization_id : null
  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Select an organization before updating settings' }, { status: 400 })
  }

  const prevSigned = org.require_signed_urls
  const prevCacheTtl = org.cache_control_ttl_seconds
  const prevCustomDomain = org.custom_domain
  const prevOriginEnforce = org.enforce_origin_allowlist

  if (body.filename_strategy !== undefined) {
    if (body.filename_strategy !== 'title' && body.filename_strategy !== 'id') {
      return NextResponse.json({ detail: 'Invalid filename strategy' }, { status: 422 })
    }
    org.filename_strategy = body.filename_strategy
  }

  if (body.max_upload_bytes !== undefined) {
    const val = Number(body.max_upload_bytes)
    if (!Number.isFinite(val) || val < 1_048_576 || val > 52_428_800) {
      return NextResponse.json({ detail: 'Max upload size must be between 1 MB and 50 MB' }, { status: 422 })
    }
    org.max_upload_bytes = Math.round(val)
  }

  if (body.storage_limit_bytes !== undefined) {
    const val = Number(body.storage_limit_bytes)
    if (!Number.isFinite(val) || val < 1_073_741_824 || val > 53_687_091_200) {
      return NextResponse.json({ detail: 'Storage limit must be between 1 GB and 50 GB' }, { status: 422 })
    }
    const usedBytes = organizationUsedBytes(org.id)
    if (val < usedBytes) {
      return NextResponse.json(
        { code: 'DVX_QUOTA_EXCEEDED', detail: 'Storage limit cannot be lower than current usage' },
        { status: 409 },
      )
    }
    org.storage_limit_bytes = Math.round(val)
  }

  if (body.monthly_write_ops_limit !== undefined) {
    const val = Number(body.monthly_write_ops_limit)
    if (!Number.isFinite(val) || val < 1_000 || val > 1_000_000_000) {
      return NextResponse.json({ detail: 'Invalid monthly write ops limit' }, { status: 422 })
    }
    org.monthly_write_ops_limit = Math.round(val)
  }

  if (body.monthly_read_ops_limit !== undefined) {
    const val = Number(body.monthly_read_ops_limit)
    if (!Number.isFinite(val) || val < 10_000 || val > 10_000_000_000) {
      return NextResponse.json({ detail: 'Invalid monthly read ops limit' }, { status: 422 })
    }
    org.monthly_read_ops_limit = Math.round(val)
  }

  if (body.monthly_spend_cap_usd !== undefined) {
    const val = Number(body.monthly_spend_cap_usd)
    if (!Number.isFinite(val) || val < 0 || val > 100_000) {
      return NextResponse.json({ detail: 'Monthly spend cap must be between $0 and $100,000' }, { status: 422 })
    }
    org.monthly_spend_cap_usd = Number(val.toFixed(2))
  }

  if (body.auto_convert_format !== undefined) {
    if (typeof body.auto_convert_format !== 'string' || !VALID_FORMATS.has(body.auto_convert_format)) {
      return NextResponse.json({ detail: 'Invalid auto conversion format' }, { status: 422 })
    }
    org.auto_convert_format = body.auto_convert_format as typeof org.auto_convert_format
  }

  if (body.compression_quality !== undefined) {
    const val = Number(body.compression_quality)
    if (!Number.isFinite(val) || val < 1 || val > 100) {
      return NextResponse.json({ detail: 'Compression quality must be between 1 and 100' }, { status: 422 })
    }
    org.compression_quality = Math.round(val)
  }

  if (body.lossless !== undefined) org.lossless = Boolean(body.lossless)
  if (body.strip_exif !== undefined) org.strip_exif = Boolean(body.strip_exif)
  if (body.generate_variants !== undefined) org.generate_variants = Boolean(body.generate_variants)

  if (body.max_width !== undefined) {
    const val = Number(body.max_width)
    if (!Number.isFinite(val) || val < 64 || val > 8192) {
      return NextResponse.json({ detail: 'Max width must be between 64 and 8192 px' }, { status: 422 })
    }
    org.max_width = Math.round(val)
  }

  if (body.max_height !== undefined) {
    const val = Number(body.max_height)
    if (!Number.isFinite(val) || val < 64 || val > 8192) {
      return NextResponse.json({ detail: 'Max height must be between 64 and 8192 px' }, { status: 422 })
    }
    org.max_height = Math.round(val)
  }

  if (body.custom_domain !== undefined) {
    if (body.custom_domain === null || body.custom_domain === '') {
      org.custom_domain = null
    } else if (typeof body.custom_domain === 'string') {
      const check = validateExternalHttpUrl(body.custom_domain, { requireHttps: true, allowCustomDomainPath: true })
      if (!check.ok) {
        return NextResponse.json({ detail: `Custom domain error: ${check.detail}` }, { status: 422 })
      }
      org.custom_domain = check.url
    } else {
      return NextResponse.json({ detail: 'Invalid custom domain' }, { status: 422 })
    }
  }

  if (body.allowed_origins !== undefined) {
    if (!Array.isArray(body.allowed_origins)) {
      return NextResponse.json({ detail: 'Allowed origins must be an array' }, { status: 422 })
    }
    const cleaned: string[] = []
    for (const item of body.allowed_origins) {
      if (typeof item !== 'string') continue
      const trimmed = item.trim().replace(/\/+$/, '')
      if (!trimmed) continue
      try {
        const parsed = new URL(trimmed)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          cleaned.push(parsed.origin)
        }
      } catch {
        return NextResponse.json({ detail: `Invalid origin URL: ${trimmed}` }, { status: 422 })
      }
    }
    org.allowed_origins = Array.from(new Set(cleaned))
  }

  if (body.enforce_origin_allowlist !== undefined) org.enforce_origin_allowlist = Boolean(body.enforce_origin_allowlist)
  if (body.require_signed_urls !== undefined) org.require_signed_urls = Boolean(body.require_signed_urls)

  if (body.url_ttl_seconds !== undefined) {
    const val = Number(body.url_ttl_seconds)
    if (!Number.isFinite(val) || val < 60 || val > 604800) {
      return NextResponse.json({ detail: 'Signed URL TTL must be between 60s and 7 days' }, { status: 422 })
    }
    org.url_ttl_seconds = Math.round(val)
  }

  if (body.cache_control_ttl_seconds !== undefined) {
    const val = Number(body.cache_control_ttl_seconds)
    if (!Number.isFinite(val) || val < 0 || val > 31536000) {
      return NextResponse.json({ detail: 'Cache TTL must be between 0 and 31536000 seconds' }, { status: 422 })
    }
    org.cache_control_ttl_seconds = Math.round(val)
  }

  if (body.cache_mode !== undefined) {
    if (body.cache_mode !== 'immutable' && body.cache_mode !== 'revalidate') {
      return NextResponse.json({ detail: 'Cache mode must be immutable or revalidate' }, { status: 422 })
    }
    org.cache_mode = body.cache_mode
  }

  if (body.storage_driver !== undefined) {
    if (body.storage_driver !== 'DVX_OBJECT_STORE' && body.storage_driver !== 'DVX_LOCAL_FS') {
      return NextResponse.json({ detail: 'Storage driver must be DVX_OBJECT_STORE or DVX_LOCAL_FS' }, { status: 422 })
    }
    org.storage_driver = body.storage_driver
  }

  if (body.object_store_endpoint !== undefined) {
    if (body.object_store_endpoint === null || body.object_store_endpoint === '') {
      org.object_store_endpoint = null
    } else if (typeof body.object_store_endpoint === 'string') {
      const check = validateExternalHttpUrl(body.object_store_endpoint, { requireHttps: true })
      if (!check.ok) {
        return NextResponse.json({ detail: `Object store endpoint error: ${check.detail}` }, { status: 422 })
      }
      org.object_store_endpoint = check.url
    }
  }

  if (body.object_store_bucket !== undefined) {
    org.object_store_bucket =
      typeof body.object_store_bucket === 'string' && body.object_store_bucket.trim()
        ? body.object_store_bucket.trim().slice(0, 128)
        : null
  }

  if (body.object_store_region !== undefined) {
    org.object_store_region =
      typeof body.object_store_region === 'string' && body.object_store_region.trim()
        ? body.object_store_region.trim().slice(0, 64)
        : null
  }

  if (typeof body.object_store_access_key === 'string' && body.object_store_access_key.trim()) {
    org.object_store_access_key_hash = sha256Hex(body.object_store_access_key.trim())
  }
  if (typeof body.object_store_secret_key === 'string' && body.object_store_secret_key.trim()) {
    org.object_store_secret_hash = sha256Hex(body.object_store_secret_key.trim())
  }

  if (body.retention_days !== undefined) {
    if (body.retention_days === null || body.retention_days === '') {
      org.retention_days = null
    } else {
      const val = Number(body.retention_days)
      if (!Number.isFinite(val) || val < 1 || val > 3650) {
        return NextResponse.json({ detail: 'Retention days must be between 1 and 3650' }, { status: 422 })
      }
      org.retention_days = Math.round(val)
    }
  }

  if (body.capacity_policy !== undefined) {
    if (body.capacity_policy !== 'block' && body.capacity_policy !== 'prune_oldest') {
      return NextResponse.json({ detail: 'Invalid capacity policy' }, { status: 422 })
    }
    org.capacity_policy = body.capacity_policy
  }

  if (body.alert_threshold_pct !== undefined) {
    const val = Number(body.alert_threshold_pct)
    if (!Number.isFinite(val) || val < 10 || val > 100) {
      return NextResponse.json({ detail: 'Alert threshold must be between 10% and 100%' }, { status: 422 })
    }
    org.alert_threshold_pct = Math.round(val)
  }

  if (body.webhook_url !== undefined) {
    if (body.webhook_url === null || body.webhook_url === '') {
      org.webhook_url = null
    } else if (typeof body.webhook_url === 'string') {
      const check = validateExternalHttpUrl(body.webhook_url)
      if (!check.ok) {
        return NextResponse.json({ detail: `Webhook URL error: ${check.detail}` }, { status: 422 })
      }
      org.webhook_url = check.url
    }
  }

  if (typeof body.webhook_secret === 'string' && body.webhook_secret.trim()) {
    org.webhook_secret = body.webhook_secret.trim()
  }

  if (body.webhook_events !== undefined && Array.isArray(body.webhook_events)) {
    org.webhook_events = body.webhook_events.filter(
      (ev): ev is WebhookEventType => typeof ev === 'string' && VALID_WEBHOOK_EVENTS.has(ev as WebhookEventType),
    )
  }

  if (
    org.require_signed_urls !== prevSigned ||
    org.cache_control_ttl_seconds !== prevCacheTtl ||
    org.custom_domain !== prevCustomDomain ||
    org.enforce_origin_allowlist !== prevOriginEnforce
  ) {
    getImageDeliveryCache().invalidateOrganization(org.id)
  }

  appendAuditLog(
    org.id,
    user,
    'workspace.settings_updated',
    `Updated workspace policies (${org.storage_driver}, ${org.auto_convert_format}, ${org.cache_mode || 'immutable'}, ${org.require_signed_urls ? 'signed URLs' : 'public URLs'})`,
    {
      storage_driver: org.storage_driver,
      auto_convert_format: org.auto_convert_format,
      cache_mode: org.cache_mode || 'immutable',
      cache_control_ttl_seconds: org.cache_control_ttl_seconds,
      require_signed_urls: org.require_signed_urls,
      enforce_origin_allowlist: org.enforce_origin_allowlist,
      storage_limit_bytes: org.storage_limit_bytes,
      monthly_spend_cap_usd: org.monthly_spend_cap_usd,
    },
  )

  void dispatchWebhook(org, 'workspace.updated', {
    storage_driver: org.storage_driver,
    auto_convert_format: org.auto_convert_format,
    storage_limit_bytes: org.storage_limit_bytes,
  })

  const config = getConfig()
  recordRequestEvent(org.id, 'PATCH', '/v1/dashboard/settings', 200, performance.now() - startedAt)
  saveStoreState()

  return NextResponse.json({
    ...serializeWorkspaceSettings(org),
    rate_card: config.rateCard,
  })
}
