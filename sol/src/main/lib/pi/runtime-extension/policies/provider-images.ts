// Drop empty `data:image/...;base64,` parts before forwarding the provider payload. Some
// providers reject the request entirely if any data URL is empty/invalid, even when other
// parts are valid; we silently strip those parts and leave everything else untouched.

export function validDataImageUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i.exec(value.trim())
  return Boolean(match && match[1].replace(/\s/g, '').length > 0)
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
