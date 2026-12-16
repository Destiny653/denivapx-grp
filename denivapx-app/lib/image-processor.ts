import sharp, { type Metadata, type OutputInfo, type Sharp } from 'sharp'

export type ImageOptimizationOptions = {
  auto_convert_format: 'original' | 'webp' | 'avif' | 'jpeg' | 'png'
  compression_quality: number
  lossless: boolean
  max_width: number
  max_height: number
  strip_exif: boolean
  generate_variants: boolean
}

export type OnDemandVariantName = 'thumb' | 'medium'

export const ON_DEMAND_VARIANT_WIDTHS: Record<OnDemandVariantName, number> = {
  thumb: 320,
  medium: 800,
}

export type ProcessedVariant = {
  name: OnDemandVariantName
  width: number
  height: number
  size_bytes: number
  content_type: string
  bytes: Uint8Array
}

export type ProcessedImageResult = {
  filename: string
  contentType: string
  bytes: Uint8Array
  width: number
  height: number
  originalSizeBytes: number
  optimizedSizeBytes: number
  exifStripped: boolean
  variants: ProcessedVariant[]
}

function replaceExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.')
  const base = dot > 0 ? filename.slice(0, dot) : filename
  return `${base}.${ext}`
}

function inferFormatFromFilenameOrType(
  sourceFormat: string | undefined,
  contentType: string,
  filename: string,
): string {
  if (sourceFormat) return sourceFormat.toLowerCase()
  const lowerType = contentType.toLowerCase()
  if (lowerType.includes('webp')) return 'webp'
  if (lowerType.includes('avif') || lowerType.includes('heif')) return 'avif'
  if (lowerType.includes('png')) return 'png'
  if (lowerType.includes('gif')) return 'gif'
  if (lowerType.includes('jpeg') || lowerType.includes('jpg')) return 'jpeg'
  const ext = filename.split('.').pop()?.toLowerCase() || ''
  if (ext === 'webp' || ext === 'avif' || ext === 'png' || ext === 'gif' || ext === 'jpeg' || ext === 'jpg') {
    return ext
  }
  return 'jpeg'
}

function resolveTargetFormat(
  requested: ImageOptimizationOptions['auto_convert_format'],
  sourceFormat: string | undefined,
  contentType: string,
  filename: string,
): { format: 'webp' | 'avif' | 'jpeg' | 'png' | 'gif'; ext: string; contentType: string } {
  const normalized =
    requested === 'original'
      ? inferFormatFromFilenameOrType(sourceFormat, contentType, filename)
      : requested
  switch (normalized) {
    case 'webp':
      return { format: 'webp', ext: 'webp', contentType: 'image/webp' }
    case 'avif':
    case 'heif':
      return { format: 'avif', ext: 'avif', contentType: 'image/avif' }
    case 'png':
      return { format: 'png', ext: 'png', contentType: 'image/png' }
    case 'gif':
      return { format: 'gif', ext: 'gif', contentType: 'image/gif' }
    case 'jpeg':
    case 'jpg':
    default:
      return { format: 'jpeg', ext: 'jpg', contentType: 'image/jpeg' }
  }
}

function applyFormat(
  pipeline: Sharp,
  format: 'webp' | 'avif' | 'jpeg' | 'png' | 'gif',
  quality: number,
  lossless: boolean,
  hasAlpha: boolean,
  isVariant = false,
): Sharp {
  switch (format) {
    case 'webp':
      return pipeline.webp({
        quality,
        lossless,
        effort: isVariant ? 2 : 4,
        smartSubsample: !lossless,
      })
    case 'avif':
      return pipeline.avif({
        quality,
        lossless,
        effort: isVariant ? 1 : 2,
      })
    case 'png':
      return pipeline.png({
        compressionLevel: 9,
        palette: !lossless,
        quality: lossless ? 100 : quality,
        effort: isVariant ? 4 : 8,
      })
    case 'gif':
      return pipeline.gif()
    case 'jpeg':
    default: {
      const prepped = hasAlpha ? pipeline.flatten({ background: '#ffffff' }) : pipeline
      return prepped.jpeg({ quality, mozjpeg: true })
    }
  }
}

export async function processImageUpload(
  inputBytes: Uint8Array,
  originalFilename: string,
  originalContentType: string,
  options: ImageOptimizationOptions,
): Promise<ProcessedImageResult> {
  const originalSizeBytes = inputBytes.byteLength
  const quality = Math.min(100, Math.max(1, Math.round(options.compression_quality)))

  let metadata: Metadata
  try {
    metadata = await sharp(inputBytes, { failOn: 'none' }).metadata()
  } catch {
    return {
      filename: originalFilename,
      contentType: originalContentType || 'application/octet-stream',
      bytes: inputBytes,
      width: 0,
      height: 0,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      exifStripped: false,
      variants: [],
    }
  }

  const effectiveRequestedFormat = options.auto_convert_format || 'webp'
  const target = resolveTargetFormat(
    effectiveRequestedFormat,
    metadata.format,
    originalContentType,
    originalFilename,
  )

  const runEncode = async (preserveMeta: boolean) => {
    let pipeline = sharp(inputBytes, {
      failOn: 'none',
      animated: target.format === 'gif' || (target.format === 'webp' && (metadata.pages ?? 1) > 1),
    })

    if (target.format !== 'gif') {
      pipeline = pipeline.toColorspace('srgb')
    }

    if (options.strip_exif || !preserveMeta) {
      pipeline = pipeline.rotate()
    } else {
      pipeline = pipeline.keepMetadata()
    }

    const maxW = Math.max(64, Math.round(options.max_width))
    const maxH = Math.max(64, Math.round(options.max_height))
    if ((metadata.width && metadata.width > maxW) || (metadata.height && metadata.height > maxH)) {
      pipeline = pipeline.resize({
        width: maxW,
        height: maxH,
        fit: 'inside',
        withoutEnlargement: true,
      })
    }

    pipeline = applyFormat(pipeline, target.format, quality, options.lossless, Boolean(metadata.hasAlpha), false)
    return pipeline.toBuffer({ resolveWithObject: true })
  }

  let optimizedBuffer: Buffer
  let info: OutputInfo
  try {
    const res = await runEncode(!options.strip_exif)
    optimizedBuffer = res.data
    info = res.info
  } catch {
    try {
      // Fallback without preserving incompatible metadata chunks across formats
      const res = await runEncode(false)
      optimizedBuffer = res.data
      info = res.info
    } catch {
      // Final safe fallback: clean single-frame WebP conversion so uploads never remain raw PNG/JPEG when WebP is selected
      const res = await sharp(inputBytes, { failOn: 'none' })
        .rotate()
        .toColorspace('srgb')
        .webp({ quality, lossless: options.lossless })
        .toBuffer({ resolveWithObject: true })
      optimizedBuffer = res.data
      info = res.info
    }
  }

  return {
    filename: replaceExtension(originalFilename, target.ext),
    contentType: target.contentType,
    bytes: new Uint8Array(optimizedBuffer),
    width: info.width,
    height: info.height,
    originalSizeBytes,
    optimizedSizeBytes: optimizedBuffer.byteLength,
    exifStripped: options.strip_exif,
    variants: [],
  }
}

export async function generateImageVariantOnDemand(
  primaryBytes: Uint8Array,
  variantName: OnDemandVariantName,
  fallbackContentType: string,
  options?: { quality?: number; lossless?: boolean },
): Promise<ProcessedVariant | null> {
  const maxWidth = ON_DEMAND_VARIANT_WIDTHS[variantName]
  if (!maxWidth || primaryBytes.byteLength === 0) return null

  let metadata: Metadata
  try {
    metadata = await sharp(primaryBytes, { failOn: 'none' }).metadata()
  } catch {
    return null
  }

  if (metadata.format === 'gif') {
    return null
  }

  const target = resolveTargetFormat(
    'original',
    metadata.format,
    fallbackContentType,
    `variant.${metadata.format || 'webp'}`,
  )
  const quality = Math.min(100, Math.max(1, Math.round(options?.quality ?? 82)))
  const lossless = Boolean(options?.lossless)

  try {
    let varPipe = sharp(primaryBytes, { failOn: 'none' })
      .toColorspace('srgb')
      .resize({
        width: maxWidth,
        fit: 'inside',
        withoutEnlargement: true,
      })
    varPipe = applyFormat(varPipe, target.format, quality, lossless, Boolean(metadata.hasAlpha), true)
    const { data: varBuf, info: varInfo } = await varPipe.toBuffer({ resolveWithObject: true })
    return {
      name: variantName,
      width: varInfo.width,
      height: varInfo.height,
      size_bytes: varBuf.byteLength,
      content_type: target.contentType,
      bytes: new Uint8Array(varBuf),
    }
  } catch {
    return null
  }
}
