import { NextResponse, type NextRequest } from 'next/server'

import {
  getAuthenticatedUser,
  getRequestOrigin,
  getStore,
  requireApiKey,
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

  const origin = org.custom_domain ? org.custom_domain.replace(/\/+$/, '') : getRequestOrigin(request)
  const url = new URL(`${origin}/v1/images/${image.id}/file`)
  if (variant) url.searchParams.set('variant', variant)
  const version = image.version || image.etag.replace(/"/g, '').slice(0, 12)
  if (version) url.searchParams.set('v', version)
  const { exp, sig } = signDeliveryParams(image.id, variant, ttl)
  url.searchParams.set('exp', String(exp))
  url.searchParams.set('sig', sig)

  return NextResponse.json({
    url: url.toString(),
    expires_at: new Date(exp * 1000).toISOString(),
  })
}
