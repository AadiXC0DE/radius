import { ensureFaviconDataUri } from '@renderer/shared/lib/favicon-cache'

type FaviconEdge = 'bottom' | 'left' | 'right' | 'top'

type SampledColor = {
  blue: number
  green: number
  red: number
}

export type PinnedFaviconBorderColors = Record<FaviconEdge, string>

const FAVICON_BORDER_SAMPLE_SIZE = 32
const pinnedFaviconBorderCache = new Map<string, PinnedFaviconBorderColors | null>()
const pinnedFaviconBorderInflight = new Map<string, Promise<PinnedFaviconBorderColors | null>>()

function loadFaviconImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to load favicon for pinned tab border'))
    image.src = src
  })
}

function isOpaquePixel(data: Uint8ClampedArray, index: number): boolean {
  return data[index + 3] > 24
}

function getPixelSaturation(data: Uint8ClampedArray, index: number): number {
  const red = data[index]
  const green = data[index + 1]
  const blue = data[index + 2]
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  return max === 0 ? 0 : (max - min) / max
}

function isColorfulPixel(data: Uint8ClampedArray, index: number): boolean {
  if (!isOpaquePixel(data, index)) return false
  const max = Math.max(data[index], data[index + 1], data[index + 2])
  return getPixelSaturation(data, index) > 0.12 && max > 36 && max < 248
}

function toSoftBorderColor(red: number, green: number, blue: number): string {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const saturation = max === 0 ? 0 : (max - min) / max
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722
  const targetLuminance = saturation < 0.12 ? 164 : 126
  const liftToTarget = luminance < targetLuminance
    ? (targetLuminance - luminance) / (255 - luminance)
    : 0
  const mixWithWhite = Math.max(0.34, liftToTarget)
  const metallicTint = saturation < 0.12 ? 0.12 : 0
  const liftedRed = red * (1 - mixWithWhite) + 255 * mixWithWhite
  const liftedGreen = green * (1 - mixWithWhite) + 255 * mixWithWhite
  const liftedBlue = blue * (1 - mixWithWhite) + 255 * mixWithWhite
  const softRed = Math.round(liftedRed * (1 - metallicTint) + 191 * metallicTint)
  const softGreen = Math.round(liftedGreen * (1 - metallicTint) + 203 * metallicTint)
  const softBlue = Math.round(liftedBlue * (1 - metallicTint) + 219 * metallicTint)
  return `rgba(${softRed}, ${softGreen}, ${softBlue}, 0.88)`
}

function sampleAverageColor(
  imageData: ImageData,
  bounds: { maxX: number; maxY: number; minX: number; minY: number },
  edge: FaviconEdge | null,
  colorfulOnly: boolean,
): SampledColor | null {
  const { data, width } = imageData
  const bandSize = Math.max(1, Math.ceil(Math.min(
    bounds.maxX - bounds.minX + 1,
    bounds.maxY - bounds.minY + 1,
  ) * 0.28))
  let red = 0
  let green = 0
  let blue = 0
  let weight = 0

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const inEdge = edge === null
        ? true
        : edge === 'top'
          ? y <= bounds.minY + bandSize - 1
          : edge === 'right'
            ? x >= bounds.maxX - bandSize + 1
            : edge === 'bottom'
              ? y >= bounds.maxY - bandSize + 1
              : x <= bounds.minX + bandSize - 1
      if (!inEdge) continue

      const index = (y * width + x) * 4
      if (colorfulOnly ? !isColorfulPixel(data, index) : !isOpaquePixel(data, index)) continue

      const alphaWeight = data[index + 3] / 255
      red += data[index] * alphaWeight
      green += data[index + 1] * alphaWeight
      blue += data[index + 2] * alphaWeight
      weight += alphaWeight
    }
  }

  if (weight === 0) return null
  return {
    blue: blue / weight,
    green: green / weight,
    red: red / weight,
  }
}

function shouldUseFaviconAccent(color: SampledColor): boolean {
  const max = Math.max(color.red, color.green, color.blue)
  const min = Math.min(color.red, color.green, color.blue)
  const saturation = max === 0 ? 0 : (max - min) / max
  const luminance = color.red * 0.2126 + color.green * 0.7152 + color.blue * 0.0722
  return saturation < 0.12 || luminance < 82
}

async function sampleFaviconBorderColors(src: string): Promise<PinnedFaviconBorderColors | null> {
  const image = await loadFaviconImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = FAVICON_BORDER_SAMPLE_SIZE
  canvas.height = FAVICON_BORDER_SAMPLE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null

  context.clearRect(0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)
  context.drawImage(image, 0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)

  const imageData = context.getImageData(0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)
  const { data, width, height } = imageData
  const bounds = {
    maxX: -1,
    maxY: -1,
    minX: width,
    minY: height,
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      if (!isOpaquePixel(data, index)) continue
      bounds.minX = Math.min(bounds.minX, x)
      bounds.maxX = Math.max(bounds.maxX, x)
      bounds.minY = Math.min(bounds.minY, y)
      bounds.maxY = Math.max(bounds.maxY, y)
    }
  }

  if (bounds.maxX < bounds.minX || bounds.maxY < bounds.minY) return null

  const faviconAccent = sampleAverageColor(imageData, bounds, null, true)

  const edgeColor = (edge: FaviconEdge) => {
    const colorfulEdge = sampleAverageColor(imageData, bounds, edge, true)
    const sampledEdge = colorfulEdge ?? sampleAverageColor(imageData, bounds, edge, false)
    if (!sampledEdge) return null

    const color = !colorfulEdge && faviconAccent && shouldUseFaviconAccent(sampledEdge)
      ? faviconAccent
      : sampledEdge
    return toSoftBorderColor(color.red, color.green, color.blue)
  }

  const top = edgeColor('top')
  const right = edgeColor('right')
  const bottom = edgeColor('bottom')
  const left = edgeColor('left')
  if (!top || !right || !bottom || !left) return null

  return { bottom, left, right, top }
}

export async function getPinnedFaviconBorderColors(
  favicon: string,
): Promise<PinnedFaviconBorderColors | null> {
  if (pinnedFaviconBorderCache.has(favicon)) {
    return pinnedFaviconBorderCache.get(favicon) ?? null
  }

  const existing = pinnedFaviconBorderInflight.get(favicon)
  if (existing) return existing

  const task = ensureFaviconDataUri(favicon)
    .then((dataUri) => dataUri ? sampleFaviconBorderColors(dataUri) : null)
    .then((colors) => {
      pinnedFaviconBorderCache.set(favicon, colors)
      pinnedFaviconBorderInflight.delete(favicon)
      return colors
    })
    .catch(() => {
      pinnedFaviconBorderCache.set(favicon, null)
      pinnedFaviconBorderInflight.delete(favicon)
      return null
    })

  pinnedFaviconBorderInflight.set(favicon, task)
  return task
}
