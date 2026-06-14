// Drop empty, invalid, or provider-unsupported `data:image/...;base64,` parts before
// forwarding the provider payload. Some providers reject the entire request if any image
// URL is invalid or uses an unsupported media type (for example `image/svg+xml`), even
// when other parts are valid; we silently strip those parts and leave everything else
// untouched. Sol rasterizes SVGs to PNG before this point, so an SVG reaching this guard
// is a missed normalization path rather than a provider-safe payload.

const PROVIDER_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
])

export function validDataImageUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(value.trim())
  if (!match || !PROVIDER_IMAGE_MIME_TYPES.has(match[1].toLowerCase())) return false
  return match[2].replace(/\s/g, '').length > 0
}

export function isInvalidProviderImagePart(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as { image_url?: unknown }).image_url === 'string' &&
      ((value as { image_url: string }).image_url).startsWith('data:image/') &&
      !validDataImageUrl((value as { image_url: string }).image_url),
  )
}

export interface ImageSanitizationResult<T> {
  value: T
  changed: boolean
}

export function sanitizeProviderPayloadImages<T = unknown>(value: T): ImageSanitizationResult<T> {
  if (Array.isArray(value)) {
    let changed = false
    const sanitized: unknown[] = []
    for (const item of value) {
      if (isInvalidProviderImagePart(item)) {
        changed = true
        continue
      }
      const next = sanitizeProviderPayloadImages(item)
      changed = changed || next.changed
      sanitized.push(next.value)
    }
    return { value: (changed ? sanitized : value) as T, changed }
  }

  if (!value || typeof value !== 'object') return { value, changed: false }

  let changed = false
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(value as Record<string, unknown>)) {
    const next = sanitizeProviderPayloadImages(current)
    changed = changed || next.changed
    output[key] = next.value
  }
  return { value: (changed ? output : value) as T, changed }
}
