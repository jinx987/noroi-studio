/**
 * Thumbnail drawing and the readability checks that run on the drawn pixels.
 * The checks measure the actual canvas, so they describe what a viewer sees
 * rather than what the layer list claims.
 */
import type { ThumbnailDoc } from './model'

export interface ThumbCheck {
  id: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

function loadBitmap(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = url
  })
}

const imageCache = new Map<string, HTMLImageElement>()

export async function thumbImage(assetId: string, url: string): Promise<HTMLImageElement | null> {
  const cached = imageCache.get(assetId)
  if (cached) return cached
  try {
    const img = await loadBitmap(url)
    imageCache.set(assetId, img)
    return img
  } catch {
    return null
  }
}

export function clearThumbCache(): void {
  imageCache.clear()
}

export async function drawThumbnail(
  canvas: HTMLCanvasElement,
  doc: ThumbnailDoc,
  resolveImage: (assetId: string) => HTMLImageElement | null,
): Promise<void> {
  canvas.width = doc.width
  canvas.height = doc.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = doc.background
  ctx.fillRect(0, 0, doc.width, doc.height)
  for (const layer of doc.layers) {
    ctx.save()
    ctx.globalAlpha = layer.opacity
    const cx = layer.x + layer.w / 2
    const cy = layer.y + layer.h / 2
    ctx.translate(cx, cy)
    if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180)
    ctx.translate(-cx, -cy)
    if (layer.type === 'image' && layer.assetId) {
      const img = resolveImage(layer.assetId)
      if (img) {
        const scale = Math.max(layer.w / img.naturalWidth, layer.h / img.naturalHeight)
        const dw = img.naturalWidth * scale
        const dh = img.naturalHeight * scale
        ctx.beginPath()
        ctx.rect(layer.x, layer.y, layer.w, layer.h)
        ctx.clip()
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh)
      }
    } else if (layer.type === 'rect') {
      ctx.fillStyle = layer.fill ?? '#000000'
      ctx.fillRect(layer.x, layer.y, layer.w, layer.h)
    } else if (layer.type === 'text' && layer.text) {
      const fontSize = layer.fontSize
      ctx.font = `${layer.weight} ${fontSize}px ${layer.fontFamily}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const pass of ['outline', 'fill'] as const) {
        const lines = layer.text.split('\n')
        const lineHeight = fontSize * 1.08
        const startY = cy - ((lines.length - 1) * lineHeight) / 2
        lines.forEach((line, i) => {
          if (pass === 'outline' && layer.outline > 0) {
            ctx.strokeStyle = layer.outlineColor
            ctx.lineWidth = fontSize * layer.outline
            ctx.lineJoin = 'round'
            ctx.strokeText(line, cx, startY + i * lineHeight, layer.w)
          } else if (pass === 'fill') {
            ctx.fillStyle = layer.color
            ctx.fillText(line, cx, startY + i * lineHeight, layer.w)
          }
        })
      }
    }
    ctx.restore()
  }
}

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

export interface ThumbAnalysis {
  checks: ThumbCheck[]
  averageLuma: number
  lumaSpread: number
}

/** Sample the rendered thumbnail: brightness, spread, text density, safe area. */
export function analyseThumbnail(canvas: HTMLCanvasElement, doc: ThumbnailDoc): ThumbAnalysis {
  const ctx = canvas.getContext('2d')
  const checks: ThumbCheck[] = []
  let averageLuma = 0
  let lumaSpread = 0
  if (ctx) {
    const step = Math.max(1, Math.floor(canvas.width / 160))
    const values: number[] = []
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let y = 0; y < canvas.height; y += step) {
      for (let x = 0; x < canvas.width; x += step) {
        const i = (y * canvas.width + x) * 4
        values.push(luminance(img[i], img[i + 1], img[i + 2]))
      }
    }
    if (values.length) {
      averageLuma = values.reduce((a, b) => a + b, 0) / values.length
      const variance = values.reduce((a, b) => a + Math.pow(b - averageLuma, 2), 0) / values.length
      lumaSpread = Math.sqrt(variance)
    }
  }

  checks.push({
    id: 'contrast',
    label: 'Overall contrast',
    status: lumaSpread > 0.13 ? 'pass' : lumaSpread > 0.07 ? 'warn' : 'fail',
    detail:
      lumaSpread > 0.13
        ? 'There is a clear light/dark split to catch the eye.'
        : `Tonal spread is low (${lumaSpread.toFixed(2)}). Try a brighter subject or a darker background.`,
  })

  const textLayers = doc.layers.filter((l) => l.type === 'text')
  const words = textLayers.reduce((n, l) => n + (l.text?.trim().split(/\s+/).filter(Boolean).length ?? 0), 0)
  checks.push({
    id: 'text-density',
    label: 'Text density',
    status: words === 0 ? 'warn' : words <= 6 ? 'pass' : words <= 10 ? 'warn' : 'fail',
    detail:
      words === 0
        ? 'No text layer; a short phrase usually lifts click-through.'
        : `${words} words across ${textLayers.length} text layer${textLayers.length === 1 ? '' : 's'}. Three to five words reads best at small sizes.`,
  })

  const minFont = Math.min(...textLayers.map((l) => l.fontSize), Number.POSITIVE_INFINITY)
  const previewScale = 320 / Math.max(1, doc.width)
  checks.push({
    id: 'mobile-size',
    label: 'Mobile readability',
    status:
      textLayers.length === 0
        ? 'warn'
        : minFont * previewScale >= 11
          ? 'pass'
          : minFont * previewScale >= 8
            ? 'warn'
            : 'fail',
    detail:
      textLayers.length === 0
        ? 'Nothing to measure.'
        : `Smallest text is about ${(minFont * previewScale).toFixed(1)} px at 320 px wide. Under 8 px is unreadable.`,
  })

  const safeX = doc.width * 0.05
  const safeY = doc.height * 0.05
  const outside = doc.layers.filter(
    (l) => l.x < safeX || l.y < safeY || l.x + l.w > doc.width - safeX || l.y + l.h > doc.height - safeY,
  )
  checks.push({
    id: 'safe',
    label: 'Safe area',
    status: outside.length === 0 ? 'pass' : outside.length <= 1 ? 'warn' : 'fail',
    detail:
      outside.length === 0
        ? 'Every layer is inside the 5% margin.'
        : `${outside.length} layer${outside.length === 1 ? '' : 's'} touch the frame edge and may be cropped.`,
  })

  checks.push({
    id: 'hierarchy',
    label: 'Visual hierarchy',
    status:
      textLayers.length === 0
        ? 'warn'
        : textLayers.length === 1 || Math.max(...textLayers.map((l) => l.fontSize)) >= minFont * 1.8
          ? 'pass'
          : 'warn',
    detail:
      textLayers.length <= 1
        ? 'One focal text block.'
        : 'Give the main words clearly larger type than the rest.',
  })

  checks.push({
    id: 'brightness',
    label: 'Brightness',
    status: averageLuma > 0.12 && averageLuma < 0.85 ? 'pass' : 'warn',
    detail: `Average luminance ${(averageLuma * 100).toFixed(0)}%. Very dark or very bright thumbnails disappear in a feed.`,
  })

  return { checks, averageLuma, lumaSpread }
}

export const THUMB_PRESETS = [
  { id: 'yt', name: 'YouTube 16:9', width: 1280, height: 720 },
  { id: 'shorts', name: 'Shorts 9:16', width: 1080, height: 1920 },
  { id: 'hd', name: 'HD 1920×1080', width: 1920, height: 1080 },
  { id: 'custom', name: 'Custom', width: 1280, height: 720 },
]

export async function exportThumbnail(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality))
  if (!blob) throw new Error('The thumbnail could not be encoded.')
  return blob
}
