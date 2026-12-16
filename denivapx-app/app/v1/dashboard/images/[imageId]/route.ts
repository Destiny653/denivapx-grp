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

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  const { imageId } = await context.params
  const organizationId = request.nextUrl.searchParams.get('organization_id')

  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Select an organization before deleting images' }, { status: 400 })
  }

  const store = getStore()
  const image = store.images.get(imageId)
  if (!image || image.organization_id !== org.id) {
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  syncStorageTimeWeight(org.id)
  store.images.delete(imageId)
  deleteImageBlobs(imageId)
  getImageDeliveryCache().invalidateImage(org.id, imageId)

  appendAuditLog(org.id, user, 'image.deleted', `Deleted image "${image.filename}" (${image.id})`)
  void dispatchWebhook(org, 'image.deleted', { image_id: image.id, filename: image.filename })
  recordRequestEvent(
    org.id,
    'DELETE',
    `/v1/dashboard/images/${imageId}`,
    204,
    performance.now() - startedAt,
  )
  saveStoreState()

  return new NextResponse(null, { status: 204 })
}
