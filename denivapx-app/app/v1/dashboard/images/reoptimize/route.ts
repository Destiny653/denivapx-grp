import crypto from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { getImageDeliveryCache } from '@/lib/image-cache'
import { processImageUpload } from '@/lib/image-processor'
import {
  appendAuditLog,
  getAuthenticatedUser,
  getImageSourceBytes,
  getStore,
  getWorkspace,
  recordRequestEvent,
  saveStoreState,
  sha256Hex,
  slugify,
  syncStorageTimeWeight,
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

  let organizationId: string | null = null
  let body: Record<string, unknown> = {}
  try {
    body = (await request.json()) as Record<string, unknown>
    if (typeof body.organization_id === 'string' && body.organization_id) {
      organizationId = body.organization_id
    }
  } catch {
    organizationId = request.nextUrl.searchParams.get('organization_id')
  }

  const workspace = getWorkspace(user, organizationId)
  if (workspace.error) {
    return NextResponse.json({ detail: workspace.error.detail }, { status: workspace.error.status })
  }
  const org = workspace.organization
  if (!org) {
    return NextResponse.json({ detail: 'Select an organization first' }, { status: 400 })
  }

  const validFormats = new Set(['original', 'webp', 'avif', 'jpeg', 'png'])
  const effectiveFormat =
    typeof body.auto_convert_format === 'string' && validFormats.has(body.auto_convert_format)
      ? (body.auto_convert_format as typeof org.auto_convert_format)
      : org.auto_convert_format
  const effectiveQuality =
    typeof body.compression_quality === 'number' && Number.isFinite(body.compression_quality)
      ? Math.min(100, Math.max(1, Math.round(body.compression_quality)))
      : org.compression_quality
  const effectiveLossless = typeof body.lossless === 'boolean' ? body.lossless : org.lossless
  const effectiveMaxWidth =
    typeof body.max_width === 'number' && Number.isFinite(body.max_width)
      ? Math.min(8192, Math.max(64, Math.round(body.max_width)))
      : org.max_width
  const effectiveMaxHeight =
    typeof body.max_height === 'number' && Number.isFinite(body.max_height)
      ? Math.min(8192, Math.max(64, Math.round(body.max_height)))
      : org.max_height
  const effectiveStripExif = typeof body.strip_exif === 'boolean' ? body.strip_exif : org.strip_exif
  const effectiveGenerateVariants =
    typeof body.generate_variants === 'boolean' ? body.generate_variants : org.generate_variants

  const store = getStore()
  const targets = Array.from(store.images.values()).filter((img) => img.organization_id === org.id)
  syncStorageTimeWeight(org.id)

  let updatedCount = 0
  for (const img of targets) {
    const sourceBytes = getImageSourceBytes(img)
    if (sourceBytes.byteLength === 0) continue

    const sourceFilename = img.original_filename || img.filename
    const sourceContentType = img.original_content_type || img.content_type

    const processed = await processImageUpload(sourceBytes, sourceFilename, sourceContentType, {
      auto_convert_format: effectiveFormat,
      compression_quality: effectiveQuality,
      lossless: effectiveLossless,
      max_width: effectiveMaxWidth,
      max_height: effectiveMaxHeight,
      strip_exif: effectiveStripExif,
      generate_variants: effectiveGenerateVariants,
    })

    const extDot = processed.filename.lastIndexOf('.')
    const ext = extDot > 0 ? processed.filename.slice(extDot) : ''
    const displayFilename =
      org.filename_strategy === 'id'
        ? `${img.id}${ext}`
        : img.title
          ? `${slugify(img.title)}${ext}`
          : processed.filename

    img.filename = displayFilename
    img.original_filename = sourceFilename
    img.original_content_type = sourceContentType
    img.sourceData = sourceBytes
    img.data = processed.bytes
    img.size_bytes = processed.optimizedSizeBytes
    img.width = processed.width
    img.height = processed.height
    img.exif_stripped = processed.exifStripped
    img.content_type = processed.contentType
    const contentHash = crypto.createHash('sha256').update(processed.bytes).digest('hex').slice(0, 12)
    img.etag = `"${sha256Hex(`${img.id}:${contentHash}:${processed.optimizedSizeBytes}:${processed.contentType}`).slice(0, 24)}"`
    img.version = contentHash
    img.variants = processed.variants.map((v) => ({
      name: v.name,
      width: v.width,
      height: v.height,
      size_bytes: v.size_bytes,
      content_type: v.content_type,
      data: v.bytes,
    }))
    writeImageBlobs(img)
    getImageDeliveryCache().invalidateImage(org.id, img.id)
    updatedCount += 1
  }

  appendAuditLog(
    org.id,
    user,
    'images.reoptimized',
    `Re-optimized ${updatedCount} workspace image${updatedCount === 1 ? '' : 's'} to ${(org.auto_convert_format || 'webp')?.toUpperCase()} (${org.compression_quality}%, max ${org.max_width}×${org.max_height})`,
    { updated_count: updatedCount, format: org.auto_convert_format, quality: org.compression_quality },
  )
  recordRequestEvent(org.id, 'POST', '/v1/dashboard/images/reoptimize', 200, performance.now() - startedAt)
  saveStoreState()

  return NextResponse.json({ updated_count: updatedCount })
}
