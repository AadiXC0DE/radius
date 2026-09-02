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
