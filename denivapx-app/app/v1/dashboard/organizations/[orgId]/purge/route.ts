import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'

import {
  appendAuditLog,
  deleteImageBlobs,
  dispatchWebhook,
  getAuthenticatedUser,
  getStore,
  getWorkspace,
  recordRequestEvent,
  saveStoreState,
  syncStorageTimeWeight,
  verifySameOrigin,
} from '@/lib/server-store'

export async function POST(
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

  let confirm = ''
  try {
    const body = (await request.json()) as { confirm?: unknown }
    confirm = typeof body.confirm === 'string' ? body.confirm.trim() : ''
  } catch {
    confirm = ''
  }

  if (confirm !== 'PURGE' && confirm !== org.name) {
    return NextResponse.json({ detail: 'Enter "PURGE" or the workspace name to confirm image purge' }, { status: 422 })
  }

  syncStorageTimeWeight(org.id)
  const store = getStore()
  let purgedCount = 0
  for (const [imageId, img] of store.images.entries()) {
    if (img.organization_id === org.id) {
      store.images.delete(imageId)
      deleteImageBlobs(imageId)
      purgedCount += 1
    }
  }
  getImageDeliveryCache().invalidateOrganization(org.id)

  appendAuditLog(org.id, user, 'workspace.storage_purged', `Purged ${purgedCount} images from "${org.name}"`, {
    purged_count: purgedCount,
  })
  void dispatchWebhook(org, 'image.deleted', { purged_count: purgedCount, reason: 'workspace_purge' })
  recordRequestEvent(org.id, 'POST', `/v1/dashboard/organizations/${orgId}/purge`, 200, performance.now() - startedAt)
  saveStoreState()

  return NextResponse.json({ purged_count: purgedCount })
}
