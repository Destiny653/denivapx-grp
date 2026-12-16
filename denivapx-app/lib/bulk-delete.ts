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

const MAX_BULK_DELETE_IDS = 100

export async function handleBulkImageDelete(request: NextRequest, routeLabel: string) {
  const startedAt = performance.now()
  const auth = requireApiKey(request)
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status })
  }

  let body: { image_ids?: unknown; ids?: unknown }
  try {
    body = (await request.json()) as { image_ids?: unknown; ids?: unknown }
  } catch {
    return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
  }

  const rawList = Array.isArray(body.image_ids) ? body.image_ids : Array.isArray(body.ids) ? body.ids : null
  if (!rawList || rawList.length === 0) {
    return NextResponse.json({ detail: 'Provide at least one image ID in image_ids' }, { status: 400 })
  }

  const uniqueIds = Array.from(
    new Set(
      rawList
        .filter((item): item is string => typeof item === 'string')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  )

  if (uniqueIds.length === 0) {
    return NextResponse.json({ detail: 'Provide at least one valid image ID' }, { status: 400 })
  }
  if (uniqueIds.length > MAX_BULK_DELETE_IDS) {
    return NextResponse.json(
      { detail: `A bulk delete request may contain at most ${MAX_BULK_DELETE_IDS} image IDs` },
      { status: 413 },
    )
  }

  const store = getStore()
  const org = store.organizations.get(auth.organizationId)
  const deletedIds: string[] = []
  const notFoundIds: string[] = []
  const deletedFilenames: string[] = []

  syncStorageTimeWeight(auth.organizationId)
  const cache = getImageDeliveryCache()

  for (const imageId of uniqueIds) {
    const image = store.images.get(imageId)
    if (!image || image.organization_id !== auth.organizationId) {
      notFoundIds.push(imageId)
      continue
    }
    store.images.delete(imageId)
    deleteImageBlobs(imageId)
    cache.invalidateImage(auth.organizationId, imageId)
    deletedIds.push(imageId)
    deletedFilenames.push(image.filename)
  }

  if (org && deletedIds.length > 0) {
    void dispatchWebhook(org, 'image.deleted', {
      image_ids: deletedIds,
      filenames: deletedFilenames,
      count: deletedIds.length,
    })
  }

  recordRequestEvent(auth.organizationId, request.method, routeLabel, 200, performance.now() - startedAt)
  if (deletedIds.length > 0) {
    saveStoreState()
  }

  return NextResponse.json({
    deleted_ids: deletedIds,
    not_found_ids: notFoundIds,
    deleted_count: deletedIds.length,
  })
}
