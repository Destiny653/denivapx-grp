import { NextResponse, type NextRequest } from 'next/server'

import { deliverCachedImage } from '@/lib/image-delivery'
import {
  getAuthenticatedUser,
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

function resolvePrivateAuthorization(
  request: NextRequest,
  org: OrganizationRecord | undefined,
  imageId: string,
  variantName: string | null,
): { authorized: boolean; signedExpSec: number | null } {
  if (!org || !org.require_signed_urls) {
    return { authorized: true, signedExpSec: null }
  }

  const exp = request.nextUrl.searchParams.get('exp')
  const sig = request.nextUrl.searchParams.get('sig')
  if (verifyDeliverySignature(imageId, variantName, exp, sig)) {
    const expNum = Number(exp)
    return { authorized: true, signedExpSec: Number.isFinite(expNum) ? expNum : null }
  }

  const apiAuth = requireApiKey(request)
  if (apiAuth.ok && apiAuth.organizationId === org.id) {
    return { authorized: true, signedExpSec: null }
  }

  const user = getAuthenticatedUser(request)
  if (user && (user.role === 'admin' || user.id === org.owner_user_id)) {
    return { authorized: true, signedExpSec: null }
  }

  return { authorized: false, signedExpSec: null }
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
  const variantsEnabled = org ? org.generate_variants : true
  const variant =
    variantsEnabled &&
    image.content_type !== 'image/gif' &&
    (variantParam === 'thumb' || variantParam === 'medium')
      ? (image.variants.find((v) => v.name === variantParam) ?? {
          name: variantParam,
          width: variantParam === 'thumb' ? Math.min(image.width || 320, 320) : Math.min(image.width || 800, 800),
          height: image.height || 0,
          size_bytes: 0,
          content_type: image.content_type,
          data: new Uint8Array(0),
        })
      : null

  const corsCheck = resolveCorsAndOriginCheck(request, org)
  if (!corsCheck.allowed) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin is not permitted by workspace delivery policy' },
      { status: 403 },
    )
  }

  // Strictly enforce authorization BEFORE any cache lookup or private payload access
  const authResult = resolvePrivateAuthorization(request, org, image.id, variant ? variant.name : null)
  if (!authResult.authorized) {
    return NextResponse.json(
      { code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Valid signed delivery token or workspace authorization required' },
      { status: 403 },
    )
  }

  // Never emit wildcard CORS on private/authenticated assets
  const safeCorsOrigin =
    org?.require_signed_urls && corsCheck.corsOrigin === '*' ? null : corsCheck.corsOrigin

  const hasVersionParam = Boolean(request.nextUrl.searchParams.get('v')?.trim())
  const downloadMode = request.nextUrl.searchParams.get('download') === '1'

  const delivered = await deliverCachedImage({
    image,
    org,
    variant,
    hasVersionParam,
    ifNoneMatch: request.headers.get('if-none-match'),
    edgeCacheHeader: request.headers.get('x-dvx-cache'),
    downloadMode,
    corsOrigin: safeCorsOrigin,
    method,
    signedUrlExpiresAtSec: authResult.signedExpSec,
  })

  if (delivered.cacheStatus === 'EDGE_304') {
    incrementEdgeCacheHit(image.organization_id)
  } else if (delivered.originFetched) {
    // Only true cache misses that read from R2/origin increment Class B read_ops!
    incrementReadOp(image.organization_id, variant ? 'transform_origin_read' : 'fetch', 1)
  }

  if (delivered.status === 304 || method === 'HEAD' || !delivered.body) {
    return new NextResponse(null, { status: delivered.status, headers: delivered.headers })
  }

  return new NextResponse(Buffer.from(delivered.body), {
    status: delivered.status,
    headers: delivered.headers,
  })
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
