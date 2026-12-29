import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'
import { processImageUpload } from '@/lib/image-processor'
import {
  buildObjectKey,
  checkWriteBudgetAndQuota,
  deleteImageBlobs,
  dispatchWebhook,
  getConfig,
  getRequestOrigin,
  getStore,
  incrementWriteOp,
  recordRequestEvent,
  requireApiKey,
  resolveCacheControl,
  saveStoreState,
  sha256Hex,
  slugify,
  syncStorageTimeWeight,
  toImageResponse,
  validateUploadFile,
  writeImageBlobs,
} from '@/lib/server-store'

export async function GET(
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
    recordRequestEvent(auth.organizationId, 'GET', `/v1/images/${imageId}`, 404, performance.now() - startedAt)
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  const org = store.organizations.get(auth.organizationId)
  recordRequestEvent(auth.organizationId, 'GET', `/v1/images/${imageId}`, 200, performance.now() - startedAt)
  return NextResponse.json(toImageResponse(image, getRequestOrigin(request), org))
}

export async function PATCH(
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
    recordRequestEvent(auth.organizationId, 'PATCH', `/v1/images/${imageId}`, 404, performance.now() - startedAt)
    return NextResponse.json({ detail: 'Image not found' }, { status: 404 })
  }

  const org = store.organizations.get(auth.organizationId)
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  const contentTypeHeader = (request.headers.get('content-type') || '').toLowerCase()
  let nextTitle: string | null | undefined
  let nextDescription: string | null | undefined
  let nextFilename: string | undefined
  let replacementFile: File | null = null

  if (contentTypeHeader.includes('multipart/form-data')) {
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json({ detail: 'Invalid multipart form payload' }, { status: 400 })
    }
    const fileField = formData.get('file')
    if (fileField instanceof File) {
      replacementFile = fileField
    }
    if (formData.has('title')) {
      const raw = formData.get('title')
      nextTitle = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 255) : null
    }
    if (formData.has('description')) {
      const raw = formData.get('description')
      nextDescription = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 2000) : null
    }
    if (formData.has('filename')) {
      const raw = formData.get('filename')
      if (typeof raw === 'string' && raw.trim()) {
        nextFilename = raw.trim().slice(0, 255)
      }
    }
  } else {
    let body: { title?: unknown; description?: unknown; filename?: unknown }
    try {
      body = (await request.json()) as { title?: unknown; description?: unknown; filename?: unknown }
    } catch {
      return NextResponse.json({ detail: 'Invalid JSON payload' }, { status: 400 })
    }
    if ('title' in body) {
      if (body.title === null || body.title === '') {
        nextTitle = null
      } else if (typeof body.title === 'string') {
        nextTitle = body.title.trim().slice(0, 255) || null
      } else {
        return NextResponse.json({ detail: 'title must be a string or null' }, { status: 422 })
      }
    }
    if ('description' in body) {
      if (body.description === null || body.description === '') {
        nextDescription = null
      } else if (typeof body.description === 'string') {
        nextDescription = body.description.trim().slice(0, 2000) || null
      } else {
        return NextResponse.json({ detail: 'description must be a string or null' }, { status: 422 })
      }
    }
    if ('filename' in body) {
      if (typeof body.filename === 'string' && body.filename.trim()) {
        nextFilename = body.filename.trim().slice(0, 255)
      } else {
        return NextResponse.json({ detail: 'filename must be a non-empty string' }, { status: 422 })
      }
    }
  }

  if (
    replacementFile === null &&
    nextTitle === undefined &&
    nextDescription === undefined &&
    nextFilename === undefined
  ) {
    return NextResponse.json(
      { detail: 'Provide at least one field to update (file, title, description, or filename)' },
      { status: 400 },
    )
  }

  syncStorageTimeWeight(org.id)

  if (nextTitle !== undefined) image.title = nextTitle
  if (nextDescription !== undefined) image.description = nextDescription

  if (replacementFile !== null) {
    const config = getConfig()
    const validated = await validateUploadFile(replacementFile, org.max_upload_bytes, config.allowedExtensions)
    if (!validated.ok) {
      recordRequestEvent(auth.organizationId, 'PATCH', `/v1/images/${imageId}`, validated.status, performance.now() - startedAt)
      return NextResponse.json({ detail: validated.detail }, { status: validated.status })
    }

    const processed = await processImageUpload(validated.bytes, validated.filename, validated.contentType, {
      auto_convert_format: org.auto_convert_format || 'webp',
      compression_quality: org.compression_quality,
      lossless: org.lossless,
      max_width: org.max_width,
      max_height: org.max_height,
      strip_exif: org.strip_exif,
      generate_variants: org.generate_variants,
    })

    const oldTotalBytes = image.size_bytes + (image.variants?.reduce((sum, v) => sum + v.size_bytes, 0) ?? 0)
    const newTotalBytes = processed.bytes.byteLength + processed.variants.reduce((sum, v) => sum + v.size_bytes, 0)
    const deltaBytes = Math.max(0, newTotalBytes - oldTotalBytes)

    const quotaCheck = checkWriteBudgetAndQuota(org, deltaBytes, 1)
    if (!quotaCheck.ok) {
      recordRequestEvent(auth.organizationId, 'PATCH', `/v1/images/${imageId}`, quotaCheck.status, performance.now() - startedAt)
      return NextResponse.json({ code: quotaCheck.code, detail: quotaCheck.detail }, { status: quotaCheck.status })
    }

    const extDot = processed.filename.lastIndexOf('.')
    const ext = extDot > 0 ? processed.filename.slice(extDot) : '.webp'
    const normalizedNextStem = nextFilename
      ? nextFilename.replace(/[/\\]/g, '').replace(/\.[^.]+$/, '').trim()
      : ''
    const resolvedFilename = normalizedNextStem
      ? `${normalizedNextStem}${ext}`
      : org.filename_strategy === 'id'
        ? `${image.id}${ext}`
        : image.title
          ? `${slugify(image.title)}${ext}`
          : processed.filename

    const contentHash = crypto.createHash('sha256').update(processed.bytes).digest('hex').slice(0, 12)
    const cacheMode = image.cache_mode || org.cache_mode || 'immutable'
    image.filename = resolvedFilename
    image.original_filename = validated.filename
    image.original_content_type = validated.contentType
    image.size_bytes = processed.optimizedSizeBytes
    image.original_size_bytes = processed.originalSizeBytes
    image.width = processed.width
    image.height = processed.height
    image.exif_stripped = processed.exifStripped
    image.content_type = processed.contentType
    image.etag = `"${sha256Hex(`${image.id}:${contentHash}:${processed.optimizedSizeBytes}:${processed.contentType}`).slice(0, 24)}"`
    image.version = contentHash
    image.cache_mode = cacheMode
    image.cache_control = resolveCacheControl(org, cacheMode)
    image.object_key = buildObjectKey(org.id, image.id, contentHash, resolvedFilename, processed.contentType)
    image.data = processed.bytes
    image.sourceData = validated.bytes
    image.variants = processed.variants.map((v) => ({
      name: v.name,
      object_key: buildObjectKey(org.id, image.id, contentHash, resolvedFilename, v.content_type, v.name),
      width: v.width,
      height: v.height,
      size_bytes: v.size_bytes,
      content_type: v.content_type,
      data: v.bytes,
    }))

    deleteImageBlobs(image.id)
    writeImageBlobs(image)
    incrementWriteOp(org.id, 'upload', 1)
  } else if (nextFilename !== undefined) {
    const currentExtDot = image.filename.lastIndexOf('.')
    const currentExt = currentExtDot > 0 ? image.filename.slice(currentExtDot) : '.webp'
    const safeStem = nextFilename.replace(/[/\\]/g, '').replace(/\.[^.]+$/, '').trim()
    if (safeStem) {
      image.filename = `${safeStem}${currentExt}`
    }
  }

  // Always invalidate cached image response after metadata or content update
  getImageDeliveryCache().invalidateImage(auth.organizationId, image.id)

  recordRequestEvent(auth.organizationId, 'PATCH', `/v1/images/${imageId}`, 200, performance.now() - startedAt)
  saveStoreState()
  return NextResponse.json(toImageResponse(image, getRequestOrigin(request), org))
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ imageId: string }> },
) {
  return PATCH(request, context)
}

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
