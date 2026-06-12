import { FigmaBridgeNotConnectedError, figmaBridgeRelay } from '../../figma-bridge/figma-bridge-relay.ts'

// `figma_run`: execute Figma Plugin-API JavaScript in the open editor through the Track B bridge.
// The agent's `code` runs in the plugin sandbox with the `figma` global (figma.currentPage,
// figma.getNodeByIdAsync, node.exportAsync, …). This operation just forwards to the relay and
// shapes the result; when the bridge isn't connected it returns a clean, actionable record instead
// of throwing, so the agent can fall back to the cookie/Dev-Mode read tier.

type FigmaRunInput = {
  code: string
  timeoutMs?: number
}

function parseFigmaRunInput(input: unknown): FigmaRunInput {
  const record = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  const code = typeof record.code === 'string' ? record.code : typeof record.script === 'string' ? record.script : ''
  const timeoutMs = typeof record.timeoutMs === 'number' && Number.isFinite(record.timeoutMs) ? record.timeoutMs : undefined
  return { code, timeoutMs }
}

// findSurfaceableImage (redaction.ts) won't recurse into a key literally named `image`, and only
// surfaces an object shaped { mimeType: 'image/*', data: <base64> }. Lift any image the plugin
// returned to a `render` key so it renders inline (one image, already scaled).
function liftImage(result: unknown): { mimeType: string; data: string } | null {
  const candidates: unknown[] = [result]
  if (result && typeof result === 'object') candidates.push((result as Record<string, unknown>).image)
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue
    const record = candidate as Record<string, unknown>
    const mimeType = typeof record.mimeType === 'string' ? record.mimeType : ''
    const data = typeof record.data === 'string' ? record.data : ''
    if (mimeType.startsWith('image/') && data) return { mimeType, data }
  }
  return null
}

export async function figmaRun(_context: unknown, input: unknown): Promise<Record<string, unknown>> {
  const { code, timeoutMs } = parseFigmaRunInput(input)
  if (!code.trim()) {
    return { ok: false, connected: figmaBridgeRelay.isPluginConnected(), error: 'figma_run requires a non-empty `code` string.' }
  }

  let outcome
  try {
    outcome = await figmaBridgeRelay.run(code, timeoutMs)
  } catch (error) {
    if (error instanceof FigmaBridgeNotConnectedError) {
      return { ok: false, connected: false, error: error.message }
    }
    return { ok: false, connected: figmaBridgeRelay.isPluginConnected(), error: error instanceof Error ? error.message : String(error) }
  }

  const base: Record<string, unknown> = {
    ok: outcome.ok,
    connected: true,
    editor: figmaBridgeRelay.status().editor,
  }
  if (outcome.ok) {
    base.result = outcome.result
    const image = liftImage(outcome.result)
    if (image) base.render = image
  } else {
    base.error = outcome.error ?? 'Figma Plugin API code threw (no error message).'
  }
  return base
}
