export type SentryTelemetryAttributes = Record<string, string | number | boolean | null>

export type SentryTelemetryClient = {
  addBreadcrumb?: (breadcrumb: {
    category?: string
    data?: Record<string, unknown>
    level?: 'debug' | 'info' | 'warning' | 'error'
    message?: string
  }) => void
  captureException?: (error: unknown, context?: {
    extra?: Record<string, unknown>
    tags?: Record<string, string>
  }) => void
  captureMessage?: (message: string, context?: {
    extra?: Record<string, unknown>
    level?: 'info' | 'warning' | 'error'
    tags?: Record<string, string>
  }) => void
  logger?: {
    info?: (message: string, attributes?: Record<string, unknown>) => void
    warn?: (message: string, attributes?: Record<string, unknown>) => void
    error?: (message: string, attributes?: Record<string, unknown>) => void
  }
  metrics?: {
    count?: (metric: string, value: number, options?: { attributes?: SentryTelemetryAttributes }) => void
    distribution?: (
      metric: string,
      value: number,
      options?: { attributes?: SentryTelemetryAttributes; unit?: string },
    ) => void
  }
}

export function toSentryMetricAttributes(
  properties: Record<string, unknown> | undefined,
): SentryTelemetryAttributes {
  const attributes: SentryTelemetryAttributes = {}
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      attributes[key] = value
    }
  }
  return attributes
}

export function captureTelemetryError(
  client: SentryTelemetryClient,
  category: string,
  event: string,
  properties?: Record<string, unknown>,
  error?: unknown,
): void {
  client.logger?.error?.(event, properties)
  client.addBreadcrumb?.({
    category,
    data: properties,
    level: 'error',
    message: event,
  })

  if (error instanceof Error) {
    client.captureException?.(error, {
      extra: properties,
      tags: { component: category, event },
    })
    return
  }

  client.captureMessage?.(event, {
    extra: {
      ...properties,
      error: error === undefined ? undefined : String(error),
    },
    level: 'error',
    tags: { component: category, event },
  })
}
