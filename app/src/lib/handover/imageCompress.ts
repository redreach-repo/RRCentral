/**
 * Client-side photo compression before upload: max 1200px wide, WebP at
 * quality 0.75 (JPEG where the browser cannot encode WebP, such as older
 * iPhones), aiming at about 100 to 150 KB. Runs on the phone so only small
 * files travel over a weak site signal.
 */
import { fitWithin } from './fieldHandover'

export type CompressedPhoto = { blob: Blob; type: 'image/webp' | 'image/jpeg'; ext: 'webp' | 'jpg'; width: number; height: number }

const TARGET_BYTES = 160 * 1024
let webp: boolean | null = null

/** Safari before 17 returns a PNG when asked for WebP, so test it once. */
export function canEncodeWebp(): boolean {
  if (webp !== null) return webp
  try {
    const c = document.createElement('canvas')
    c.width = 2
    c.height = 2
    webp = c.toDataURL('image/webp', 0.5).startsWith('data:image/webp')
  } catch {
    webp = false
  }
  return webp
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() }
    } catch {
      // fall back to an <img> (HEIC on some browsers, old Safari)
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress the photo'))), type, quality)
  })
}

export async function compressPhoto(file: Blob, maxWidth = 1200, quality = 0.75): Promise<CompressedPhoto> {
  const img = await decode(file)
  try {
    const size = fitWithin(img.width, img.height, maxWidth)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser cannot compress photos')
    ctx.drawImage(img.source, 0, 0, size.width, size.height)
    const useWebp = canEncodeWebp()
    const type = useWebp ? 'image/webp' : 'image/jpeg'
    let q = quality
    let blob = await toBlob(canvas, type, q)
    // Busy, detailed photos: step the quality down until it fits the target.
    while (blob.size > TARGET_BYTES && q > 0.45) {
      q -= 0.1
      blob = await toBlob(canvas, type, q)
    }
    return { blob, type, ext: useWebp ? 'webp' : 'jpg', width: size.width, height: size.height }
  } finally {
    img.close()
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}
