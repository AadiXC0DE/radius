type SearchHypothesisId = 'H1' | 'H2' | 'H3' | 'H4'

export function logSearchDebug(
  _hypothesisId: SearchHypothesisId,
  _location: string,
  _message: string,
  _data: Record<string, unknown> = {},
): void {
  // Never log raw omnibox input or suggestion rows.
}

export function logOmniboxKeywordDebug(
  _location: string,
  _message: string,
  _data: Record<string, unknown> = {},
): void {
  // Never log raw omnibox keyword input or suggestion rows.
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
