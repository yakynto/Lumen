import { normalizedThemeImageLimit, themeImageLimit, themePhotoLimit, themeSampleSide, type ThemeImage } from '../types/customTheme'

export async function uploadThemeImage(file: File): Promise<ThemeImage> {
  if (file.size < 12 || file.size > themeImageLimit) throw new Error('Invalid image size')
  const head = new DataView(await file.slice(0, 12).arrayBuffer())
  const png = head.getUint32(0) === 0x89504e47 && head.getUint32(4) === 0x0d0a1a0a
  const jpeg = head.getUint16(0) === 0xffd8 && head.getUint8(2) === 0xff
  const webp = head.getUint32(0) === 0x52494646 && head.getUint32(8) === 0x57454250
  if (!(png || jpeg || webp)) throw new Error('Unsupported image format')
  const image = await createImageBitmap(file)
  let blob: Blob
  let pixels: Uint8Array
  try {
    const factor = Math.min(1, themeSampleSide / Math.max(image.width, image.height))
    const sample = new OffscreenCanvas(Math.max(1, Math.round(image.width * factor)), Math.max(1, Math.round(image.height * factor)))
    const analysis = sample.getContext('2d', { willReadFrequently: true })
    if (!analysis) throw new Error('Image processing is unavailable')
    analysis.drawImage(image, 0, 0, sample.width, sample.height)
    pixels = new Uint8Array(analysis.getImageData(0, 0, sample.width, sample.height).data)
    const scale = Math.min(1, themePhotoLimit / Math.max(image.width, image.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Image processing is unavailable')
    context.fillStyle = '#101016'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: .88 })
  } finally { image.close() }
  if (blob.type !== 'image/jpeg' || blob.size > normalizedThemeImageLimit) throw new Error('Could not prepare image')
  return window.lumen.stageThemeImage(new Uint8Array(await blob.arrayBuffer()), pixels)
}
