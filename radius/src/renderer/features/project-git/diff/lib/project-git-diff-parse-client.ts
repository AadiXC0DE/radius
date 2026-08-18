/**
 * Renderer-side client for [../project-git-parse-worker.ts]. Keeps a single
 * lazily-spawned worker alive while parses are in flight, shuts it down after
 * a short idle period, and falls back to parsing on this thread only when the
 * worker infrastructure itself fails (spawn error, crash) — a parse that
 * fails inside the worker would fail identically here, so it is not retried.
 */
import { parseDiffFromFile, type FileContents, type FileDiffMetadata } from '@pierre/diffs'

import ParseWorkerUrl from '../../project-git-parse-worker.ts?worker&url'
import type {
  ParseDiffWorkerRequest,
  ParseDiffWorkerResponse,
} from '../../project-git-parse-worker.ts'
import { parsePatchToMetadata } from '../../project-git-patch-parse'

const PARSE_WORKER_IDLE_SHUTDOWN_MS = 30_000

class WorkerParseError extends Error {}
class WorkerUnavailableError extends Error {}

type PendingParse = {
  resolve: (metadata: FileDiffMetadata) => void
  reject: (error: Error) => void
}

let worker: Worker | null = null
let idleShutdownTimer: number | null = null
let nextRequestId = 0
const pendingParses = new Map<number, PendingParse>()

export async function parseFileDiffOffThread(
  oldFile: FileContents,
  newFile: FileContents,
): Promise<FileDiffMetadata> {
  try {
    return await requestWorkerParse({ kind: 'contents', oldFile, newFile })
  } catch (error) {
    if (error instanceof WorkerParseError) throw error
    return parseDiffFromFile(oldFile, newFile)
  }
}

export async function parseFilePatchOffThread(
  patch: string,
  name: string,
  cacheKey: string,
): Promise<FileDiffMetadata> {
  try {
    return await requestWorkerParse({ kind: 'patch', patch, name, cacheKey })
  } catch (error) {
    if (error instanceof WorkerParseError) throw error
    return parsePatchToMetadata(patch, name, cacheKey)
  }
}

function requestWorkerParse(
  request: Omit<ParseDiffWorkerRequest, 'id'>,
): Promise<FileDiffMetadata> {
  return new Promise((resolve, reject) => {
    let parseWorker: Worker
    try {
      parseWorker = ensureWorker()
    } catch (error) {
      reject(new WorkerUnavailableError(
        error instanceof Error ? error.message : 'Failed to start the diff parse worker.',
      ))
      return
    }

    const id = ++nextRequestId
    pendingParses.set(id, { resolve, reject })
    clearIdleShutdownTimer()
    parseWorker.postMessage({ ...request, id } satisfies ParseDiffWorkerRequest)
  })
}

function ensureWorker(): Worker {
  if (worker) return worker

  const spawned = new Worker(ParseWorkerUrl, { type: 'module' })
  spawned.onmessage = (event: MessageEvent<ParseDiffWorkerResponse>) => {
    const response = event.data
    const pending = pendingParses.get(response.id)
    if (!pending) return
    pendingParses.delete(response.id)
    if (response.ok) {
      pending.resolve(response.metadata)
    } else {
      pending.reject(new WorkerParseError(response.message))
    }
    if (pendingParses.size === 0) scheduleIdleShutdown()
  }
  spawned.onerror = () => {
    disposeWorker(new WorkerUnavailableError('The diff parse worker crashed.'))
  }
  worker = spawned
  return spawned
}

function disposeWorker(error: Error): void {
  const failed = Array.from(pendingParses.values())
  pendingParses.clear()
  clearIdleShutdownTimer()
  worker?.terminate()
  worker = null
  for (const pending of failed) {
    pending.reject(error)
  }
}

function scheduleIdleShutdown(): void {
  clearIdleShutdownTimer()
  idleShutdownTimer = window.setTimeout(() => {
    idleShutdownTimer = null
    if (pendingParses.size > 0) return
    worker?.terminate()
    worker = null
  }, PARSE_WORKER_IDLE_SHUTDOWN_MS)
}

function clearIdleShutdownTimer(): void {
  if (idleShutdownTimer === null) return
  window.clearTimeout(idleShutdownTimer)
  idleShutdownTimer = null
}
