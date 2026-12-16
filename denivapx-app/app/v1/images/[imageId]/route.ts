import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'
import {
  deleteImageBlobs,
  dispatchWebhook,
  getStore,
  recordRequestEvent,
  requireApiKey,
  saveStoreState,
  syncStorageTimeWeight,
} from '@/lib/server-store'

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  const startedAt = performance.now()
  const auth = requireApiKey(request)
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status })
  }

  const { imageId } = await context.params
  const store = getStore()
  const image = store.images.get(imageId)
  if (!image || image.organization_id !== auth.organizationId) {
    recordRequestEvent(auth.organizationId, 'DELETE', `/v1/images/${imageId}`, 404, performance.now() - startedAt)
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  const org = store.organizations.get(auth.organizationId)
  syncStorageTimeWeight(auth.organizationId)
  store.images.delete(imageId)
  deleteImageBlobs(imageId)
  getImageDeliveryCache().invalidateImage(auth.organizationId, imageId)

  if (org) {
    void dispatchWebhook(org, 'image.deleted', { image_id: image.id, filename: image.filename })
  }

  recordRequestEvent(auth.organizationId, 'DELETE', `/v1/images/${imageId}`, 204, performance.now() - startedAt)
  saveStoreState()
  return new NextResponse(null, { status: 204 })
}
