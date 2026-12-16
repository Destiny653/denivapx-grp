import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { handleBulkImageDelete } from '@/lib/bulk-delete'
import { processImageUpload } from '@/lib/image-processor'
import {
  checkWriteBudgetAndQuota,
  dispatchWebhook,
  getConfig,
  getRequestOrigin,
  getStore,
  incrementWriteOp,
  recordRequestEvent,
  requireApiKey,
  saveStoreState,
  sha256Hex,
  slugify,
  syncStorageTimeWeight,
  toImageResponse,
  validateUploadFile,
  writeImageBlobs,
} from '@/lib/server-store'

export async function POST(request: NextRequest) {
  const startedAt = performance.now()
  const auth = requireApiKey(request)
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status })
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ detail: 'Invalid multipart form payload' }, { status: 400 })
  }

  const files = formData.getAll('files').filter((item): item is File => item instanceof File)
  const config = getConfig()
  if (files.length === 0) {
    return NextResponse.json({ detail: 'At least one image is required' }, { status: 400 })
  }
  if (files.length > config.maxBulkUploadFiles) {
    return NextResponse.json(
      { detail: `A bulk request may contain at most ${config.maxBulkUploadFiles} images` },
      { status: 413 },
    )
  }

  const titleRaw = formData.get('title')
  const title = typeof titleRaw === 'string' && titleRaw.trim() ? titleRaw.trim() : null
  const descriptionRaw = formData.get('description')
  const description = typeof descriptionRaw === 'string' && descriptionRaw.trim() ? descriptionRaw.trim() : null

  const store = getStore()
  const org = store.organizations.get(auth.organizationId)
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  const processedItems = []
  for (const file of files) {
    const result = await validateUploadFile(file, org.max_upload_bytes, config.allowedExtensions)
    if (!result.ok) {
      recordRequestEvent(auth.organizationId, 'POST', '/v1/images/bulk', result.status, performance.now() - startedAt)
      return NextResponse.json({ detail: result.detail }, { status: result.status })
    }
    const processed = await processImageUpload(result.bytes, result.filename, result.contentType, {
      auto_convert_format: org.auto_convert_format || 'webp',
      compression_quality: org.compression_quality,
      lossless: org.lossless,
      max_width: org.max_width,
      max_height: org.max_height,
      strip_exif: org.strip_exif,
      generate_variants: org.generate_variants,
    })
    processedItems.push({
      processed,
      originalFilename: result.filename,
      originalContentType: result.contentType,
      sourceBytes: result.bytes,
    })
  }

  const uploadTotal = processedItems.reduce(
    (sum, entry) =>
      sum + entry.processed.bytes.byteLength + entry.processed.variants.reduce((vSum, v) => vSum + v.size_bytes, 0),
    0,
  )
  const quotaCheck = checkWriteBudgetAndQuota(org, uploadTotal, processedItems.length)
  if (!quotaCheck.ok) {
    recordRequestEvent(auth.organizationId, 'POST', '/v1/images/bulk', quotaCheck.status, performance.now() - startedAt)
    return NextResponse.json({ code: quotaCheck.code, detail: quotaCheck.detail }, { status: quotaCheck.status })
  }

  syncStorageTimeWeight(org.id)
  const origin = getRequestOrigin(request)
  const uploaded = processedItems.map((entry) => {
    const item = entry.processed
    const id = crypto.randomUUID()
    const extDot = item.filename.lastIndexOf('.')
    const ext = extDot > 0 ? item.filename.slice(extDot) : ''
    const displayFilename =
      org.filename_strategy === 'id'
        ? `${id}${ext}`
        : title
          ? `${slugify(title)}${ext}`
          : item.filename

    const contentHash = crypto.createHash('sha256').update(item.bytes).digest('hex').slice(0, 12)
    const record = {
      id,
      organization_id: auth.organizationId,
      filename: displayFilename,
      original_filename: entry.originalFilename,
      original_content_type: entry.originalContentType,
      title,
      description,
      size_bytes: item.optimizedSizeBytes,
      original_size_bytes: item.originalSizeBytes,
      width: item.width,
      height: item.height,
      exif_stripped: item.exifStripped,
      content_type: item.contentType,
      etag: `"${sha256Hex(`${id}:${contentHash}:${item.optimizedSizeBytes}:${item.contentType}`).slice(0, 24)}"`,
      version: contentHash,
      created_at: new Date().toISOString(),
      data: item.bytes,
      sourceData: entry.sourceBytes,
      variants: item.variants.map((v) => ({
        name: v.name,
        width: v.width,
        height: v.height,
        size_bytes: v.size_bytes,
        content_type: v.content_type,
        data: v.bytes,
      })),
    }
    store.images.set(record.id, record)
    writeImageBlobs(record)
    incrementWriteOp(org.id, 'upload', 1)
    return toImageResponse(record, origin, org)
  })

  void dispatchWebhook(org, 'image.uploaded', { count: uploaded.length, images: uploaded.map((u) => u.id) })
  if (quotaCheck.thresholdReached) {
    void dispatchWebhook(org, 'storage.threshold_reached', { threshold_pct: org.alert_threshold_pct })
  }

  recordRequestEvent(auth.organizationId, 'POST', '/v1/images/bulk', 201, performance.now() - startedAt)
  saveStoreState()
  return NextResponse.json(uploaded, { status: 201 })
}
export async function DELETE(request: NextRequest) {
  return handleBulkImageDelete(request, '/v1/images/bulk')
}
