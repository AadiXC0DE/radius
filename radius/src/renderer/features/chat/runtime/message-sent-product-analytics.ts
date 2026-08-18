type MessageSentRuntime = {
  model?: string
  provider?: string
}

type MessageSentProductAnalyticsProperties = {
  model: string
  harness: string
}

function analyticsDimension(value: string | undefined): string {
  return value?.trim() || 'unknown'
}

export function messageSentAnalyticsProvider(runtime: MessageSentRuntime): string | undefined {
  const explicitProvider = runtime.provider?.trim()
  if (explicitProvider) return explicitProvider

  const model = runtime.model?.trim()
  const slashIndex = model?.indexOf('/') ?? -1
  return model && slashIndex > 0 ? model.slice(0, slashIndex) : undefined
}

export function messageSentProductAnalyticsProperties(
  runtime: MessageSentRuntime,
  canonicalHarnessId?: string,
): MessageSentProductAnalyticsProperties {
  const provider = messageSentAnalyticsProvider(runtime)

  return {
    model: analyticsDimension(runtime.model),
    harness: analyticsDimension(canonicalHarnessId || provider),
  }
}
