import { NextResponse, type NextRequest } from 'next/server'

import {
  getAuthenticatedUser,
  getImageDeliveryBytes,
  getRequestOrigin,
  getStore,
  incrementEdgeCacheHit,
  incrementReadOp,
  requireApiKey,
  verifyDeliverySignature,
  type OrganizationRecord,
} from '@/lib/server-store'

function resolveCorsAndOriginCheck(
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
    const normalizedOrigin = originHeader.replace(/\/+$/, '')
    if (!allowedSet.has(normalizedOrigin)) {
      return { allowed: false, corsOrigin: null }
    }
    return { allowed: true, corsOrigin: normalizedOrigin }
  }

  if (refererHeader) {
    try {
      const refOrigin = new URL(refererHeader).origin
      if (!allowedSet.has(refOrigin)) {
        return { allowed: false, corsOrigin: null }
      }
      return { allowed: true, corsOrigin: refOrigin }
    } catch {
      return { allowed: false, corsOrigin: null }
    }
  }

  return { allowed: true, corsOrigin: null }
}

function isAuthorizedPrivateAccess(
  request: NextRequest,
  org: OrganizationRecord | undefined,
  imageId: string,
  variantName: string | null,
): boolean {
  if (!org || !org.require_signed_urls) return true

  const exp = request.nextUrl.searchParams.get('exp')
  const sig = request.nextUrl.searchParams.get('sig')
  if (verifyDeliverySignature(imageId, variantName, exp, sig)) {
    return true
  }

  const apiAuth = requireApiKey(request)
  if (apiAuth.ok && apiAuth.organizationId === org.id) {
    return true
  }

  const user = getAuthenticatedUser(request)
  if (user && (user.role === 'admin' || user.id === org.owner_user_id)) {
    return true
  }

  return false
}

async function handleDelivery(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
  method: 'GET' | 'HEAD',
) {
  const { imageId } = await context.params
  const store = getStore()
  const image = store.images.get(imageId)
  if (!image) {
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  const org = store.organizations.get(image.organization_id)
  const variantParam = request.nextUrl.searchParams.get('variant')
  const variant =
    variantParam === 'thumb' || variantParam === 'medium' || variantParam === 'large'
      ? image.variants.find((v) => v.name === variantParam) ?? null
      : null

  const corsCheck = resolveCorsAndOriginCheck(request, org)
  if (!corsCheck.allowed) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin is not permitted by workspace delivery policy' },
      { status: 403 },
    )
  }

  if (!isAuthorizedPrivateAccess(request, org, image.id, variant ? variant.name : null)) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Valid signed delivery token or workspace authorization required' },
      { status: 403 },
    )
  }

  const payloadBytes = getImageDeliveryBytes(image, variant ? variant.name : null)
  const contentType = variant ? variant.content_type : image.content_type
  const contentLength = variant ? variant.size_bytes : image.size_bytes
  const etag = variant ? `"${image.etag.replace(/"/g, '')}-${variant.name}"` : image.etag

  const downloadMode = request.nextUrl.searchParams.get('download') === '1'
  const baseFilename = variant
    ? image.filename.replace(/(\.[^.]+)$/, `-${variant.name}$1`)
    : image.filename
  const safeFilename = baseFilename.replace(/["\\\r\n]/g, '_')

  const ttl = org ? org.cache_control_ttl_seconds : 86400
  const cacheControl = org?.require_signed_urls
    ? `private, max-age=${ttl}`
    : `public, max-age=${ttl}, s-maxage=${ttl}`

  const headers: Record<string, string> = {
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Length': String(contentLength),
    'Content-Disposition': `${downloadMode ? 'attachment' : 'inline'}; filename="${safeFilename}"`,
    'Cache-Control': cacheControl,
    ETag: etag,
    Vary: 'Origin',
    'X-DVX-Storage-Driver': org?.storage_driver || 'DVX_OBJECT_STORE',
  }
  if (corsCheck.corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsCheck.corsOrigin
  }

  const ifNoneMatch = request.headers.get('if-none-match')
  const cacheHeader = request.headers.get('x-dvx-cache')?.toUpperCase()
  if ((ifNoneMatch && ifNoneMatch === etag) || cacheHeader === 'HIT') {
    incrementEdgeCacheHit(image.organization_id)
    headers['X-DVX-Cache'] = 'HIT'
    return new NextResponse(null, { status: 304, headers })
  }

  headers['X-DVX-Cache'] = 'MISS'
  if (method === 'HEAD') {
    incrementReadOp(image.organization_id, 'head', 1)
    return new NextResponse(null, { status: 200, headers })
  }

  incrementReadOp(image.organization_id, variant ? 'transform_origin_read' : 'fetch', 1)
  return new NextResponse(Buffer.from(payloadBytes), { status: 200, headers })
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  return handleDelivery(request, context, 'GET')
}

export async function HEAD(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  return handleDelivery(request, context, 'HEAD')
}
