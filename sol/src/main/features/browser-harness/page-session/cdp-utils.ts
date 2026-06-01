import type { WebContents } from 'electron'

import type { BrowserPageBox } from './types.ts'

export type CdpResult = Record<string, unknown>

export type ElectronDebuggerLike = WebContents['debugger'] & {
  sendCommand: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<unknown>
}

export type RuntimeEvaluationResult = {
  result?: {
    value?: unknown
    objectId?: string
    subtype?: string
    description?: string
  }
  exceptionDetails?: unknown
}

export function parseCdpResult(value: unknown): CdpResult {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as CdpResult
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as CdpResult
    } catch {
      return {}
    }
  }
  return {}
}

export function numberFrom(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function boxFromModel(model: unknown): BrowserPageBox | null {
  if (!model || typeof model !== 'object') return null
  const points = Array.isArray((model as { border?: unknown }).border)
    ? (model as { border: unknown[] }).border
    : Array.isArray((model as { content?: unknown }).content)
      ? (model as { content: unknown[] }).content
      : null
  if (!points || points.length < 8) return null
  const xs = [numberFrom(points[0]), numberFrom(points[2]), numberFrom(points[4]), numberFrom(points[6])].filter((point): point is number => point !== null)
  const ys = [numberFrom(points[1]), numberFrom(points[3]), numberFrom(points[5]), numberFrom(points[7])].filter((point): point is number => point !== null)
  if (xs.length !== 4 || ys.length !== 4) return null
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  const top = Math.min(...ys)
  const bottom = Math.max(...ys)
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

export function valueRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function isExecutionContextError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /context|execution|Cannot find|destroyed|navigation/i.test(message)
}

/**
 * Identifies CDP "context was destroyed" / "no such execution context" errors
 * that mean the cached isolated-world id is stale and the call should be
 * retried after recreating the world. Prefers the structured CDP error code
 * embedded in the message (-32000 = ProtocolError, see
 * https://chromedevtools.github.io/devtools-protocol/) and falls back to the
 * existing message regex for older Electron builds that surface the bare
 * description.
 */
export function isStaleContextError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  if (/"code"\s*:\s*-32000/.test(message)) return true
  if (/no such execution context/i.test(message)) return true
  if (/execution context was destroyed/i.test(message)) return true
  return isExecutionContextError(error)
}
