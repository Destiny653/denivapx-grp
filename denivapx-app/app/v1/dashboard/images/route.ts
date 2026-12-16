import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { processImageUpload } from '@/lib/image-processor'
import {
  appendAuditLog,
  checkWriteBudgetAndQuota,
  dispatchWebhook,
  getAuthenticatedUser,
  getConfig,
  getRequestOrigin,
  getStore,
  getWorkspace,
  incrementWriteOp,
  recordRequestEvent,
  saveStoreState,
  sha256Hex,
  slugify,
  syncStorageTimeWeight,
  toImageResponse,
  validateUploadFile,
  verifySameOrigin,
  writeImageBlobs,
} from '@/lib/server-store'

export async function POST(request: NextRequest) {
  const startedAt = performance.now()
  if (!verifySameOrigin(request)) {
    return NextResponse.json({ code: 'DVX_ORIGIN_FORBIDDEN', detail: 'Origin not permitted' }, { status: 403 })
  }
  const user = getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ detail: 'Authentication required' }, { status: 401 })
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ detail: 'Invalid multipart form payload' }, { status: 400 })
  }

  const organizationIdRaw = formData.get('organization_id')
  const organizationId = typeof organizationIdRaw === 'string' && organizationIdRaw ? organizationIdRaw : null
  const titleRaw = formData.get('title')
  const title = typeof titleRaw === 'string' && titleRaw.trim() ? titleRaw.trim() : null
  const descriptionRaw = formData.get('description')
  const description = typeof descriptionRaw === 'string' && descriptionRaw.trim() ? descriptionRaw.trim() : null

  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Select an organization before uploading images' }, { status: 400 })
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

  const processedItems = []
  for (const file of files) {
    const validated = await validateUploadFile(file, org.max_upload_bytes, config.allowedExtensions)
    if (!validated.ok) {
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
    processedItems.push({
      processed,
      originalFilename: validated.filename,
      originalContentType: validated.contentType,
      sourceBytes: validated.bytes,
    })
  }

  const incomingBytes = processedItems.reduce(
    (sum, entry) =>
      sum + entry.processed.bytes.byteLength + entry.processed.variants.reduce((vSum, v) => vSum + v.size_bytes, 0),
    0,
  )

  const quotaCheck = checkWriteBudgetAndQuota(org, incomingBytes, processedItems.length)
  if (!quotaCheck.ok) {
    recordRequestEvent(org.id, 'POST', '/v1/dashboard/images', quotaCheck.status, performance.now() - startedAt)
    return NextResponse.json({ code: quotaCheck.code, detail: quotaCheck.detail }, { status: quotaCheck.status })
  }

  syncStorageTimeWeight(org.id)
  const store = getStore()
  const origin = getRequestOrigin(request)
  const created = processedItems.map((entry) => {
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
      organization_id: org.id,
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

  appendAuditLog(
    org.id,
    user,
    'image.uploaded',
    `Uploaded ${created.length} optimized image${created.length === 1 ? '' : 's'} (${org.auto_convert_format})`,
  )
  void dispatchWebhook(org, 'image.uploaded', { count: created.length, images: created.map((c) => c.id) })
  if (quotaCheck.thresholdReached) {
    appendAuditLog(
      org.id,
      user,
      'storage.threshold_reached',
      `Workspace storage crossed ${org.alert_threshold_pct}% threshold`,
    )
    void dispatchWebhook(org, 'storage.threshold_reached', { threshold_pct: org.alert_threshold_pct })
  }

  recordRequestEvent(org.id, 'POST', '/v1/dashboard/images', 201, performance.now() - startedAt)
  saveStoreState()
  return NextResponse.json(created, { status: 201 })
}
