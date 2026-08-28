export const PRODUCT_ANALYTICS_CAPTURE_CHANNEL = 'browser-shell:product-analytics:capture'

export type ProductAnalyticsEvent =
  | 'radius_active_interval'
  | 'radius_message_sent'
  | 'radius_omnibox_search'

export const PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH = 200

export type ProductAnalyticsProperties = {
  model?: string
  harness?: string
}

export interface ProductAnalyticsCapture {
  (event: 'radius_active_interval'): void
  (event: 'radius_message_sent', properties: Required<ProductAnalyticsProperties>): void
  (event: 'radius_omnibox_search'): void
}

function normalizeDimension(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().slice(0, PRODUCT_ANALYTICS_DIMENSION_MAX_LENGTH)
  return normalized || undefined
}

export function normalizeProductAnalyticsProperties(
  event: ProductAnalyticsEvent,
  value: unknown,
): ProductAnalyticsProperties | undefined {
  if (event !== 'radius_message_sent' || !value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }

  const properties = value as Record<string, unknown>
  const model = normalizeDimension(properties.model)
  const harness = normalizeDimension(properties.harness)
  if (!model && !harness) return undefined
  return {
    ...(model ? { model } : {}),
    ...(harness ? { harness } : {}),
  }
}
