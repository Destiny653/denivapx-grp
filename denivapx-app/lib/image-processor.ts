import sharp, { type Metadata, type Sharp } from 'sharp'

export type ImageOptimizationOptions = {
  auto_convert_format: 'original' | 'webp' | 'avif' | 'jpeg' | 'png'
  compression_quality: number
  lossless: boolean
  max_width: number
  max_height: number
  strip_exif: boolean
  generate_variants: boolean
}

export type ProcessedVariant = {
  name: 'thumb' | 'medium' | 'large'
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

const VARIANT_TARGETS: Array<{ name: 'thumb' | 'medium' | 'large'; maxWidth: number }> = [
  { name: 'thumb', maxWidth: 320 },
  { name: 'medium', maxWidth: 800 },
  { name: 'large', maxWidth: 1600 },
]

function replaceExtension(filename: string, ext: string): string {
  const dot = filename.lastIndexOf('.')
  const base = dot > 0 ? filename.slice(0, dot) : filename
  return `${base}.${ext}`
}

function resolveTargetFormat(
  requested: ImageOptimizationOptions['auto_convert_format'],
  sourceFormat: string | undefined,
): { format: 'webp' | 'avif' | 'jpeg' | 'png' | 'gif'; ext: string; contentType: string } {
  const normalized = requested === 'original' ? (sourceFormat || 'jpeg') : requested
  switch (normalized) {
    case 'webp':
      return { format: 'webp', ext: 'webp', contentType: 'image/webp' }
    case 'avif':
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
): Sharp {
  switch (format) {
    case 'webp':
      return pipeline.webp({ quality, lossless })
    case 'avif':
      return pipeline.avif({ quality, lossless })
    case 'png':
      return pipeline.png({ quality: lossless ? 100 : quality, compressionLevel: 9 })
    case 'gif':
      return pipeline.gif()
    case 'jpeg':
    default:
      return pipeline.jpeg({ quality, mozjpeg: true })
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
    metadata = await sharp(inputBytes, { failOn: 'error' }).metadata()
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

  const target = resolveTargetFormat(options.auto_convert_format, metadata.format)

  let pipeline = sharp(inputBytes, { animated: target.format === 'gif' })
  if (options.strip_exif) {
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

  pipeline = applyFormat(pipeline, target.format, quality, options.lossless)
  const { data: optimizedBuffer, info } = await pipeline.toBuffer({ resolveWithObject: true })

  const variants: ProcessedVariant[] = []
  if (options.generate_variants && target.format !== 'gif') {
    for (const variant of VARIANT_TARGETS) {
      if (info.width <= variant.maxWidth && variant.name !== 'thumb') continue
      let varPipe = sharp(optimizedBuffer).resize({
        width: variant.maxWidth,
        fit: 'inside',
        withoutEnlargement: true,
      })
      if (!options.strip_exif) {
        varPipe = varPipe.keepMetadata()
      }
      varPipe = applyFormat(varPipe, target.format, quality, options.lossless)
      const { data: varBuf, info: varInfo } = await varPipe.toBuffer({ resolveWithObject: true })
      variants.push({
        name: variant.name,
        width: varInfo.width,
        height: varInfo.height,
        size_bytes: varBuf.byteLength,
        content_type: target.contentType,
        bytes: new Uint8Array(varBuf),
      })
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
    variants,
  }
}
