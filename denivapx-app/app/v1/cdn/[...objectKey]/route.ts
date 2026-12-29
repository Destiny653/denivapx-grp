import { NextResponse, type NextRequest } from 'next/server'

import {
  addUnmeteredEgress,
  findImageByObjectKey,
  getAuthenticatedUser,
  getImageDeliveryBytes,
  getRequestOrigin,
  getStore,
  incrementEdgeCacheHit,
  incrementReadOp,
  requireApiKey,
  resolveCacheControl,
  verifyDeliverySignature,
  type OrganizationRecord,
} from '@/lib/server-store'

function resolveCors(
  request: NextRequest,
  org: OrganizationRecord | undefined,
): { allowed: boolean; corsOrigin: string | null } {
  const originHeader = request.headers.get('origin')
  const refererHeader = request.headers.get('referer')
  const selfOrigin = getRequestOrigin(request)

  if (!org || !org.enforce_origin_allowlist) {
    return { allowed: true, corsOrigin: originHeader || '*' }
  }

  const allowedSet = new Set([selfOrigin, ...org.allowed_origins.map((o) => o.replace(/\/+$/, ''))])
  if (originHeader) {
    const normalized = originHeader.replace(/\/+$/, '')
    return allowedSet.has(normalized) ? { allowed: true, corsOrigin: normalized } : { allowed: false, corsOrigin: null }
  }
  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin
      return allowedSet.has(refOrigin) ? { allowed: true, corsOrigin: refOrigin } : { allowed: false, corsOrigin: null }
    } catch {
      return { allowed: false, corsOrigin: null }
    }
  }
  return { allowed: true, corsOrigin: null }
}

function isAuthorized(
  request: NextRequest,
  org: OrganizationRecord | undefined,
  imageId: string,
  variantName: string | null,
): boolean {
  if (!org || !org.require_signed_urls) return true
  const exp = request.nextUrl.searchParams.get('exp')
  const sig = request.nextUrl.searchParams.get('sig')
  if (verifyDeliverySignature(imageId, variantName, exp, sig)) return true

  const apiAuth = requireApiKey(request)
  if (apiAuth.ok && apiAuth.organizationId === org.id) return true

  const user = getAuthenticatedUser(request)
  if (user && (user.role === 'admin' || user.id === org.owner_user_id)) return true
  return false
}

async function handleCdnObject(
  request: NextRequest,
  context: { params: Promise<{ objectKey: string[] }> },
  method: 'GET' | 'HEAD',
) {
  const { objectKey: parts } = await context.params
  if (!parts || parts.length === 0 || parts.some((segment) => segment === '..' || segment.includes('\\'))) {
    return NextResponse.json({ detail: 'Invalid object key' }, { status: 400 })
  }
  const key = parts.join('/')
  const match = findImageByObjectKey(key)
  if (!match) {
    return NextResponse.json({ detail: 'Object not found' }, { status: 404 })
  }

  const { image, variant } = match
  const org = getStore().organizations.get(image.organization_id)

  const corsCheck = resolveCors(request, org)
  if (!corsCheck.allowed) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin is not permitted by workspace delivery policy' },
      { status: 403 },
    )
  }

  if (!isAuthorized(request, org, image.id, variant ? variant.name : null)) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Valid signed delivery token required' },
      { status: 403 },
    )
  }

  const bytes = getImageDeliveryBytes(image, variant ? variant.name : null)
  const contentType = variant ? variant.content_type : image.content_type
  const contentLength = variant ? variant.size_bytes : image.size_bytes
  const etag = variant ? `"${image.etag.replace(/"/g, '')}-${variant.name}"` : image.etag
  const cacheMode = image.cache_mode || org?.cache_mode || 'immutable'
  const cacheControl = image.cache_control || resolveCacheControl(org, cacheMode)

  const headers: Record<string, string> = {
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Length': String(contentLength),
    'Cache-Control': cacheControl,
    ETag: etag,
    Vary: 'Origin',
    'X-DVX-Object-Key': key,
    'X-DVX-Cache-Mode': cacheMode,
    'X-DVX-Storage-Driver': org?.storage_driver || 'DVX_OBJECT_STORE',
  }
  if (corsCheck.corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsCheck.corsOrigin
  }

  const ifNoneMatch = request.headers.get('if-none-match')
  const cacheHeader = request.headers.get('x-dvx-cache')?.toUpperCase()
  if ((ifNoneMatch && ifNoneMatch === etag) || cacheHeader === 'HIT') {
    incrementEdgeCacheHit(image.organization_id, 1, method === 'HEAD' ? 0 : contentLength)
    headers['X-DVX-Cache'] = 'HIT'
    return new NextResponse(null, { status: 304, headers })
  }

  headers['X-DVX-Cache'] = 'MISS'
  if (method === 'HEAD') {
    incrementReadOp(image.organization_id, 'head', 1)
    return new NextResponse(null, { status: 200, headers })
  }

  addUnmeteredEgress(image.organization_id, contentLength)
  incrementReadOp(image.organization_id, variant ? 'transform_origin_read' : 'fetch', 1)
  return new NextResponse(Buffer.from(bytes), { status: 200, headers })
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ objectKey: string[] }> },
) {
  return handleCdnObject(request, context, 'GET')
}

export async function HEAD(
  request: NextRequest,
  context: { params: Promise<{ objectKey: string[] }> },
) {
  return handleCdnObject(request, context, 'HEAD')
}
