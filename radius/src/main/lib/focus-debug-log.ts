import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { BrowserShellDebugLogPayload } from '@shared/debug-log/contracts'
import { FOCUS_DEBUG_MAX_EVENTS, FOCUS_DEBUG_RUN_ID } from '@shared/debug-log/focus-debug'

export function createFocusDebugWriter(filePath: string, maxBytes = 5 * 1024 * 1024) {
  const pending: string[] = []
  let writing: Promise<void> | null = null
  let dropped = 0
  let bytes: number | null = null
  const drain = async () => {
    let activeBatch = false
    try {
      await mkdir(dirname(filePath), { recursive: true })
      bytes ??= await stat(filePath).then((info) => info.size, () => 0)
      while (pending.length > 0) {
        const next = pending.shift()
        if (next === undefined) break
        activeBatch = true
        const size = Buffer.byteLength(next)
        if (bytes > 0 && bytes + size > maxBytes) {
          await rename(filePath, `${filePath}.1`)
          bytes = 0
        }
        await appendFile(filePath, next, { encoding: 'utf8', mode: 0o600 })
        bytes += size
        activeBatch = false
      }
    } catch {
      dropped += pending.length + (activeBatch ? 1 : 0)
      pending.length = 0
      bytes = null
    } finally {
      writing = null
    }
  }
  return {
    write(data: Record<string, unknown>) {
      try {
        const line = `${JSON.stringify({ ...data, droppedBatches: dropped })}\n`
        if (Buffer.byteLength(line) > 256 * 1024) {
          dropped += 1
          return
        }
        if (pending.length >= 64) {
          pending.shift()
          dropped += 1
        }
        pending.push(line)
        writing ??= drain()
      } catch {
        dropped += 1
      }
    },
    async flush() { await writing },
  }
}

let writer: ReturnType<typeof createFocusDebugWriter> | null = null
const sessionId = `${process.pid}:${Date.now()}`
let sequence = 0

export function configureFocusDebugLog(filePath: string): void {
  writer = createFocusDebugWriter(filePath)
}

export function recordMainFocusDebug(event: string, data: Record<string, unknown> = {}): void {
  writer?.write({ runId: FOCUS_DEBUG_RUN_ID, sessionId, sourceId: 'main', events: [{ sequence: ++sequence, atMs: performance.timeOrigin + performance.now(), event, data }] })
}

export function recordRendererFocusDebug(payload: BrowserShellDebugLogPayload, senderWebContentsId: number): void {
  if (payload.runId !== FOCUS_DEBUG_RUN_ID || !Array.isArray(payload.data?.events)) return
  writer?.write({
    runId: FOCUS_DEBUG_RUN_ID,
    sessionId,
    sourceId: payload.data.sourceId,
    senderWebContentsId,
    receivedAtMs: performance.timeOrigin + performance.now(),
    dropped: payload.data.dropped,
    events: payload.data.events.slice(0, FOCUS_DEBUG_MAX_EVENTS),
  })
}
