import type { WebContents } from 'electron'
import { appendFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isChatSurfaceUrl } from '../session/chat-surface-url.ts'

/**
 * Failure snapshots: when a browser tool call fails while the action trace
 * runs in `full` mode, capture the page as it was at the failure (MHTML plus
 * URL, title, viewport, scroll offset, focused element) so the eval harness
 * can replay the exact failing call against a saved page in seconds instead
 * of a 300 s live rollout.
 *
 * Sidecar files, never result fields: thrown errors carry no structure
 * through the RPC boundary, and the transcript/redaction whitelists stay
 * untouched. Each capture appends one line to `<dir>/index.jsonl`; the
 * harness collects entries by `conversationId` at task end.
 *
 * Bounded by design: one snapshot per failing cell, a hard wall-clock race so
 * a blocked main thread cannot stall the failing call further, a byte cap
 * (over it the MHTML is dropped and a visible-DOM summary kept), and never on
 * the chat surface.
 */

export const FAILURE_SNAPSHOT_TIMEOUT_MS = 3_000
export const DEFAULT_FAILURE_SNAPSHOT_MAX_BYTES = 15 * 1024 * 1024

export type FailureSnapshotReason = 'locator' | 'cell-timeout' | 'cell-error' | 'rpc-error'

export type FailureSnapshotMeta = {
  method: string
  reason: FailureSnapshotReason
  error: string
  conversationId?: string | null
  turnId?: string | null
  actionTrace?: unknown[]
}

export type FailureSnapshotRecord = {
  at: string
  method: string
  reason: FailureSnapshotReason
  error: string
  conversationId: string | null
  turnId: string | null
  url: string
  title: string
  viewport: { innerWidth: number; innerHeight: number; dpr: number } | null
  scroll: { x: number; y: number } | null
  focused: { tag: string; id: string; name: string; ariaLabel: string; role: string } | null
  mhtml: string | null
  bytes: number
  truncated: boolean
  visibleDom?: unknown
  actionTrace?: unknown[]
  captureError?: string
}

export type FailureSnapshotDeps = {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  getVisibleDom?: (maxChars: number) => Promise<unknown>
  now?: () => number
  maxBytes?: number
  timeoutMs?: number
}

type PageState = {
  url: string
  title: string
  viewport: FailureSnapshotRecord['viewport']
  scroll: FailureSnapshotRecord['scroll']
  focused: FailureSnapshotRecord['focused']
}

const PAGE_STATE_EXPRESSION = `(() => {
  const el = document.activeElement
  const attr = (name) => (el && el.getAttribute ? (el.getAttribute(name) || '') : '')
  return {
    url: location.href,
    title: document.title,
    viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight, dpr: window.devicePixelRatio || 1 },
    scroll: { x: window.scrollX, y: window.scrollY },
    focused: el && el !== document.body ? { tag: el.tagName.toLowerCase(), id: el.id || '', name: attr('name'), ariaLabel: attr('aria-label'), role: attr('role') } : null,
  }
})()`

export function resolveFailureSnapshotDir(userDataPath: string): string {
  const explicit = process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_DIR
  if (explicit && explicit.trim()) return explicit.trim()
  return join(userDataPath, 'browser-harness', 'failure-snapshots')
}

export function resolveFailureSnapshotMaxBytes(): number {
  const raw = Number(process.env.INSPECTOR_BROWSER_RUN_SNAPSHOT_MAX_BYTES)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_FAILURE_SNAPSHOT_MAX_BYTES
}

/**
 * Capture one failure snapshot. Resolves to the index record (also appended
 * to `<dir>/index.jsonl`), or null when the target is the chat surface or
 * already destroyed. Never throws: a capture failure is recorded as
 * `captureError` on a metadata-only record.
 */
export async function captureFailureSnapshot(
  wc: Pick<WebContents, 'getURL' | 'getTitle' | 'isDestroyed'>,
  meta: FailureSnapshotMeta,
  dir: string,
  deps: FailureSnapshotDeps,
): Promise<FailureSnapshotRecord | null> {
  if (wc.isDestroyed()) return null
  const currentUrl = safeUrl(wc)
  if (isChatSurfaceUrl(currentUrl)) return null
  const now = deps.now ?? Date.now
  const timeoutMs = deps.timeoutMs ?? FAILURE_SNAPSHOT_TIMEOUT_MS
  const maxBytes = deps.maxBytes ?? resolveFailureSnapshotMaxBytes()
  const at = new Date(now()).toISOString()
  const base: FailureSnapshotRecord = {
    at,
    method: meta.method,
    reason: meta.reason,
    error: String(meta.error ?? '').slice(0, 2_000),
    conversationId: meta.conversationId ?? null,
    turnId: meta.turnId ?? null,
    url: currentUrl,
    title: safeTitle(wc),
    viewport: null,
    scroll: null,
    focused: null,
    mhtml: null,
    bytes: 0,
    truncated: false,
    ...(meta.actionTrace ? { actionTrace: meta.actionTrace } : {}),
  }

  // Once the race is lost the capture keeps running; it must not leave an
  // unindexed MHTML file behind, so writes are skipped (or undone) after that.
  let timedOut = false
  const capture = (async (): Promise<FailureSnapshotRecord> => {
    const record = { ...base }
    try {
      const state = await readPageState(deps.send)
      Object.assign(record, state)
    } catch (error) {
      record.captureError = `page state: ${messageOf(error)}`
    }
    try {
      const result = await deps.send('Page.captureSnapshot', { format: 'mhtml' }) as { data?: unknown } | undefined
      const data = typeof result?.data === 'string' ? result.data : ''
      const bytes = Buffer.byteLength(data, 'utf8')
      record.bytes = bytes
      if (timedOut) return record
      if (bytes > 0 && bytes <= maxBytes) {
        await mkdir(dir, { recursive: true })
        const path = join(dir, `${fileStamp(now())}-${safeName(meta.method)}.mhtml`)
        await writeFile(path, data, 'utf8')
        if (timedOut) {
          await rm(path, { force: true }).catch(() => undefined)
          return record
        }
        record.mhtml = path
      } else if (bytes > maxBytes) {
        record.truncated = true
        if (deps.getVisibleDom) record.visibleDom = await deps.getVisibleDom(20_000).catch(() => undefined)
      }
    } catch (error) {
      record.captureError = [record.captureError, `mhtml: ${messageOf(error)}`].filter(Boolean).join('; ')
    }
    return record
  })()

  const record = await Promise.race([
    capture,
    sleep(timeoutMs).then(() => {
      timedOut = true
      return { ...base, captureError: `snapshot timed out after ${timeoutMs}ms` } as FailureSnapshotRecord
    }),
  ])
  try {
    await mkdir(dir, { recursive: true })
    await appendFile(join(dir, 'index.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')
  } catch {
    // The sidecar index is best-effort; the failing call already has its error.
  }
  return record
}

async function readPageState(send: FailureSnapshotDeps['send']): Promise<PageState> {
  const result = await send('Runtime.evaluate', { expression: PAGE_STATE_EXPRESSION, returnByValue: true }) as { result?: { value?: unknown } } | undefined
  const value = result?.result?.value
  if (!value || typeof value !== 'object') throw new Error('empty page state')
  const record = value as Record<string, unknown>
  return {
    url: typeof record.url === 'string' ? record.url : '',
    title: typeof record.title === 'string' ? record.title : '',
    viewport: (record.viewport as PageState['viewport']) ?? null,
    scroll: (record.scroll as PageState['scroll']) ?? null,
    focused: (record.focused as PageState['focused']) ?? null,
  }
}

/** Bytes on disk of a snapshot file, or 0 when missing. */
export async function snapshotFileBytes(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

function safeUrl(wc: Pick<WebContents, 'getURL'>): string {
  try {
    return wc.getURL()
  } catch {
    return ''
  }
}

function safeTitle(wc: Pick<WebContents, 'getTitle'>): string {
  try {
    return wc.getTitle()
  } catch {
    return ''
  }
}

function fileStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, '-')
}

function safeName(value: string): string {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tool'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
