function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function browserTargetPresentation(value: unknown): Record<string, unknown> | null {
  const record = recordValue(value)
  if (!record) return null
  const output: Record<string, unknown> = {}
  for (const key of ['tabId', 'id', 'webContentsId', 'targetId', 'browserTabId', 'url', 'title', 'favicon', 'host', 'label']) {
    const candidate = record[key]
    if (typeof candidate === 'string' || typeof candidate === 'number' || candidate === null) {
      output[key] = candidate
    }
  }
  return Object.keys(output).length > 0 ? output : null
}

/**
 * Keep only the small page-identity subset needed by the transcript. Browser
 * results can contain full DOMs, screenshots, and action traces, so copying all
 * `ToolResult.details` into canonical chat history would duplicate a very large
 * payload merely to render a title and favicon.
 */
export function browserPresentationDetails(value: unknown): Record<string, unknown> | undefined {
  const details = recordValue(value)
  if (!details) return undefined
  const output: Record<string, unknown> = {}

  for (const key of ['tab', 'target', 'claimed']) {
    const target = browserTargetPresentation(details[key])
    if (target) output[key] = target
  }

  const observation = recordValue(details.observation)
  if (observation) {
    const observationOutput: Record<string, unknown> = {}
    const tab = browserTargetPresentation(observation.tab)
    if (tab) observationOutput.tab = tab
    for (const key of ['url', 'title', 'favicon']) {
      if (typeof observation[key] === 'string') observationOutput[key] = observation[key]
    }
    if (Object.keys(observationOutput).length > 0) output.observation = observationOutput
  }

  const opened = Array.isArray(details.opened)
    ? details.opened.flatMap((entry) => {
        const target = browserTargetPresentation(entry)
        return target ? [target] : []
      })
    : browserTargetPresentation(details.opened)
  if (Array.isArray(opened) ? opened.length > 0 : opened) output.opened = opened

  const targetDelta = recordValue(details.targetDelta)
  if (targetDelta) {
    const compactDelta: Record<string, unknown> = {}
    for (const key of ['opened', 'closed', 'changed']) {
      if (!Array.isArray(targetDelta[key])) continue
      const targets = targetDelta[key].flatMap((entry) => {
        const target = browserTargetPresentation(entry)
        return target ? [target] : []
      })
      if (targets.length > 0) compactDelta[key] = targets
    }
    if (Object.keys(compactDelta).length > 0) output.targetDelta = compactDelta
  }

  return Object.keys(output).length > 0 ? output : undefined
}

/**
 * The runtime-owned evaluation evidence a browser result carries: the
 * verification ledger (`tab.checkpoint` claims with runtime-observed
 * assertions and decisive proof screenshots) and the per-action trace. These
 * are what the substrate-native judge and the eval runner score; they are
 * passed through untouched (image bytes become blob refs downstream in
 * `extractEventImageBlobs`, exactly as on the pi path). Never model-visible:
 * the model still only sees the redacted text rendering.
 */
export function browserEvalDetails(value: unknown): Record<string, unknown> | undefined {
  const details = recordValue(value)
  if (!details) return undefined
  const output: Record<string, unknown> = {}
  if (Array.isArray(details.verificationLedger) && details.verificationLedger.length > 0) {
    output.verificationLedger = details.verificationLedger
  }
  if (Array.isArray(details.actionTrace) && details.actionTrace.length > 0) {
    output.actionTrace = details.actionTrace
  }
  if (Array.isArray(details.reviewTrace) && details.reviewTrace.length > 0) {
    output.reviewTrace = details.reviewTrace
  }
  if (details.partialProgress && typeof details.partialProgress === 'object') {
    output.partialProgress = details.partialProgress
  }
  if (details.reviewEvidence && typeof details.reviewEvidence === 'object') {
    output.reviewEvidence = details.reviewEvidence
  }
  if (details.decisiveCheckpointFailed && typeof details.decisiveCheckpointFailed === 'object') {
    output.decisiveCheckpointFailed = details.decisiveCheckpointFailed
  }
  return Object.keys(output).length > 0 ? output : undefined
}

/**
 * What the transcript keeps for a browser tool result on the codex-bridge and
 * claude-code paths: the compact page identity for rendering plus the
 * evaluation evidence. Full DOMs, observations, and screenshots stay out.
 */
export function browserTranscriptDetails(value: unknown): Record<string, unknown> | undefined {
  const presentation = browserPresentationDetails(value)
  const evaluation = browserEvalDetails(value)
  if (!presentation && !evaluation) return undefined
  return { ...(presentation ?? {}), ...(evaluation ?? {}) }
}
