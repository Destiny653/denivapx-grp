import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { processImageUpload } from '@/lib/image-processor'
import {
  applyRetentionSweep,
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

  const file = formData.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ detail: 'Image file is required' }, { status: 400 })
  }

  const titleRaw = formData.get('title')
  const title = typeof titleRaw === 'string' && titleRaw.trim() ? titleRaw.trim() : null
  const descriptionRaw = formData.get('description')
  const description = typeof descriptionRaw === 'string' && descriptionRaw.trim() ? descriptionRaw.trim() : null

  const store = getStore()
  const config = getConfig()
  const org = store.organizations.get(auth.organizationId)
  if (!org) {
    return NextResponse.json({ detail: 'Organization not found' }, { status: 404 })
  }

  const validated = await validateUploadFile(file, org.max_upload_bytes, config.allowedExtensions)
  if (!validated.ok) {
    recordRequestEvent(auth.organizationId, 'POST', '/v1/images', validated.status, performance.now() - startedAt)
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

  const incomingBytes =
    processed.bytes.byteLength + processed.variants.reduce((sum, v) => sum + v.size_bytes, 0)
  const quotaCheck = checkWriteBudgetAndQuota(org, incomingBytes, 1)
  if (!quotaCheck.ok) {
    recordRequestEvent(auth.organizationId, 'POST', '/v1/images', quotaCheck.status, performance.now() - startedAt)
    return NextResponse.json({ code: quotaCheck.code, detail: quotaCheck.detail }, { status: quotaCheck.status })
  }

  syncStorageTimeWeight(org.id)
  const id = crypto.randomUUID()
  const extDot = processed.filename.lastIndexOf('.')
  const ext = extDot > 0 ? processed.filename.slice(extDot) : ''
  const displayFilename =
    org.filename_strategy === 'id'
      ? `${id}${ext}`
      : title
        ? `${slugify(title)}${ext}`
        : processed.filename

  const contentHash = crypto.createHash('sha256').update(processed.bytes).digest('hex').slice(0, 12)
  const record = {
    id,
    organization_id: auth.organizationId,
    filename: displayFilename,
    original_filename: validated.filename,
    original_content_type: validated.contentType,
    title,
    description,
    size_bytes: processed.optimizedSizeBytes,
    original_size_bytes: processed.originalSizeBytes,
    width: processed.width,
    height: processed.height,
    exif_stripped: processed.exifStripped,
    content_type: processed.contentType,
    etag: `"${sha256Hex(`${id}:${contentHash}:${processed.optimizedSizeBytes}:${processed.contentType}`).slice(0, 24)}"`,
    version: contentHash,
    created_at: new Date().toISOString(),
    data: processed.bytes,
    sourceData: validated.bytes,
    variants: processed.variants.map((v) => ({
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

  void dispatchWebhook(org, 'image.uploaded', { image_id: record.id, filename: record.filename })
  if (quotaCheck.thresholdReached) {
    void dispatchWebhook(org, 'storage.threshold_reached', { threshold_pct: org.alert_threshold_pct })
  }

  recordRequestEvent(auth.organizationId, 'POST', '/v1/images', 201, performance.now() - startedAt)
  saveStoreState()
  return NextResponse.json(toImageResponse(record, getRequestOrigin(request), org), { status: 201 })
}

export async function GET(request: NextRequest) {
  const startedAt = performance.now()
  const auth = requireApiKey(request)
  if (!auth.ok) {
    return NextResponse.json({ detail: auth.detail }, { status: auth.status })
  }

  const limitRaw = Number(request.nextUrl.searchParams.get('limit') ?? 50)
  const offsetRaw = Number(request.nextUrl.searchParams.get('offset') ?? 0)
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 50
  const offset = Number.isFinite(offsetRaw) ? Math.min(1_000_000, Math.max(0, Math.floor(offsetRaw))) : 0

  const store = getStore()
  const org = store.organizations.get(auth.organizationId)
  if (org) {
    applyRetentionSweep(org)
    incrementWriteOp(org.id, 'list', 1)
  }

  const origin = getRequestOrigin(request)
  const records = Array.from(store.images.values())
    .filter((img) => img.organization_id === auth.organizationId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    .slice(offset, offset + limit)
    .map((img) => toImageResponse(img, origin, org))

  recordRequestEvent(auth.organizationId, 'GET', '/v1/images', 200, performance.now() - startedAt)
  return NextResponse.json(records)
}
