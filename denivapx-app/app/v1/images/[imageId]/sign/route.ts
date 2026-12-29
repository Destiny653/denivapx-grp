import { NextResponse, type NextRequest } from 'next/server'

import {
  buildCdnDeliveryUrl,
  buildObjectKey,
  getAuthenticatedUser,
  getRequestOrigin,
  getStore,
  requireApiKey,
  resolveImageObjectKey,
  signDeliveryParams,
} from '@/lib/server-store'

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  const { imageId } = await context.params
  const store = getStore()
  const image = store.images.get(imageId)
  if (!image) {
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  const org = store.organizations.get(image.organization_id)
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  const apiAuth = requireApiKey(request)
  const sessionUser = getAuthenticatedUser(request)
  const allowed =
    (apiAuth.ok && apiAuth.organizationId === org.id) ||
    (sessionUser !== null && (sessionUser.role === 'admin' || sessionUser.id === org.owner_user_id))

  if (!allowed) {
    return NextResponse.json({ detail: 'Authorization required' }, { status: 401 })
  }

  let variant: string | null = null
  let ttl = org.url_ttl_seconds
  try {
    const body = (await request.json()) as { variant?: unknown; ttl_seconds?: unknown }
    if (body.variant === 'thumb' || body.variant === 'medium' || body.variant === 'large') {
      variant = body.variant
    }
    if (typeof body.ttl_seconds === 'number' && body.ttl_seconds >= 60 && body.ttl_seconds <= 604800) {
      ttl = Math.round(body.ttl_seconds)
    }
  } catch {
    // Optional body
  }

  const version = image.version || image.etag.replace(/"/g, '').slice(0, 12)
  const { exp, sig } = signDeliveryParams(image.id, variant, ttl)
  const requestOrigin = getRequestOrigin(request)
  const originUrl = new URL(`${requestOrigin}/v1/images/${image.id}/file`)
  if (variant) originUrl.searchParams.set('variant', variant)
  if (version) originUrl.searchParams.set('v', version)
  originUrl.searchParams.set('exp', String(exp))
  originUrl.searchParams.set('sig', sig)

  const matchedVariant = variant ? image.variants.find((v) => v.name === variant) ?? null : null
  const objectKey =
    matchedVariant || !variant
      ? resolveImageObjectKey(image, matchedVariant)
      : buildObjectKey(org.id, image.id, version, image.filename, image.content_type, variant)
  const rawCdn = buildCdnDeliveryUrl(org, objectKey, image.id, variant)
  let cdnUrl: string | null = null
  if (rawCdn) {
    const parsed = new URL(rawCdn)
    parsed.searchParams.set('exp', String(exp))
    parsed.searchParams.set('sig', sig)
    cdnUrl = parsed.toString()
  }

  return NextResponse.json({
    url: cdnUrl ?? originUrl.toString(),
    cdn_url: cdnUrl,
    origin_url: originUrl.toString(),
    object_key: objectKey,
    expires_at: new Date(exp * 1000).toISOString(),
  })
}
