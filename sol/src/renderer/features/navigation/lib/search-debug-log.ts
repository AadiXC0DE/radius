const SEARCH_DEBUG_RUN_ID = 'search-timeout-r1'

type SearchHypothesisId = 'H1' | 'H2' | 'H3' | 'H4'

type DebugLogWindow = Window & {
  browserShell?: {
    debugLog?: (payload: {
      runId: string
      hypothesisId: SearchHypothesisId
      location: string
      message: string
      data: Record<string, unknown>
    }) => Promise<boolean>
  }
}

export function logSearchDebug(
  hypothesisId: SearchHypothesisId,
  location: string,
  message: string,
  data: Record<string, unknown> = {},
): void {
  const payload = {
    runId: SEARCH_DEBUG_RUN_ID,
    hypothesisId,
    location,
    message,
    data,
  }
  console.info(`[SEARCH][${hypothesisId}] ${location}: ${message}`, data)
  void (window as DebugLogWindow).browserShell?.debugLog?.(payload).catch(() => {})
}

export function describeSearchError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    }
  }
  return { message: String(error) }
}
