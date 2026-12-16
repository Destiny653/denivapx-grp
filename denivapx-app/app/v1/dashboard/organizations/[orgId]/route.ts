import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'

import {
  appendAuditLog,
  deleteImageBlobs,
  getAuthenticatedUser,
  getStore,
  getWorkspace,
  organizationSummary,
  recordRequestEvent,
  saveStoreState,
  slugify,
  verifySameOrigin,
} from '@/lib/server-store'

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> },
) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const { orgId } = await context.params
  const workspace = getWorkspace(user, orgId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  let body: { name?: unknown; avatar_color?: unknown }
  try {
    body = (await request.json()) as { name?: unknown; avatar_color?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const previousName = org.name
  if (typeof body.name === 'string') {
    const nextName = body.name.trim()
    if (!nextName || nextName.length > 255) {
      return NextResponse.json({ detail: 'Organization name must be 1–255 characters' }, { status: 422 })
    }
    org.name = nextName
    org.slug = `${slugify(nextName)}-${org.id.slice(-6)}`
  }
  if (typeof body.avatar_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.avatar_color.trim())) {
    org.avatar_color = body.avatar_color.trim()
  }

  appendAuditLog(
    org.id,
    user,
    'workspace.profile_updated',
    `Updated organization profile ("${previousName}" → "${org.name}")`,
  )
  recordRequestEvent(org.id, 'PATCH', `/v1/dashboard/organizations/${orgId}`, 200, performance.now() - startedAt)
  saveStoreState()

  return NextResponse.json(organizationSummary(org))
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ orgId: string }> },
) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const { orgId } = await context.params
  const workspace = getWorkspace(user, orgId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  let confirmName = ''
  try {
    const body = (await request.json()) as { confirm_name?: unknown }
    confirmName = typeof body.confirm_name === 'string' ? body.confirm_name.trim() : ''
  } catch {
    confirmName = ''
  }

  if (confirmName !== org.name) {
    return NextResponse.json(
      { detail: `Enter the exact workspace name ("${org.name}") to confirm deletion` },
      { status: 422 },
    )
  }

  const store = getStore()
  for (const [imageId, img] of store.images.entries()) {
    if (img.organization_id === org.id) {
      store.images.delete(imageId)
      deleteImageBlobs(imageId)
    }
  }
  for (const [keyId, key] of store.apiKeys.entries()) {
    if (key.organization_id === org.id) store.apiKeys.delete(keyId)
  }
  store.organizations.delete(org.id)
  getImageDeliveryCache().invalidateOrganization(org.id)

  appendAuditLog(org.id, user, 'workspace.deleted', `Deleted workspace "${org.name}" and all associated keys/images`)
  recordRequestEvent(org.id, 'DELETE', `/v1/dashboard/organizations/${orgId}`, 204, performance.now() - startedAt)
  saveStoreState()

  return new NextResponse(null, { status: 204 })
}
