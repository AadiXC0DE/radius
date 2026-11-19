import type { DiscoverBrowserImportsResult } from '@shared/profiles/contracts'

import { discoverBrowserImports } from './browser-import-discovery.ts'
import { discoveryScopeFromArgs } from './browser-import-discovery-scope.ts'

export type BrowserImportDiscoveryWorkerMessage =
  | { ok: true; result: DiscoverBrowserImportsResult }
  | { ok: false; error: string }

// Utility-process / worker-thread entry: runs the synchronous discovery scan
// (profile-directory sweeps plus execFileSync probes into sqlite3, osascript,
// and python) without blocking the Electron main process. Posts a single
// message; the parent kills the process after receiving it. See
// browser-import-discovery-background.ts for the parent side.
// This repo's Electron typings don't augment NodeJS.Process with the
// utility-process `parentPort`, so type it structurally.
type UtilityProcessGlobal = NodeJS.Process & {
  parentPort?: { postMessage(message: unknown): void }
}

const maybeParentPort = threadParentPort ?? (process as UtilityProcessGlobal).parentPort
if (!maybeParentPort) {
  // Fail fast — before the scan — so the parent's exit handler rejects
  // immediately instead of silently dropping the result and waiting out the
  // parent-side timeout.
  console.error('[browser-import] discovery worker has no parentPort; start it via utilityProcess or Worker')
  process.exit(1)
}
const parentPort = maybeParentPort

function post(message: BrowserImportDiscoveryWorkerMessage): void {
  parentPort.postMessage(message)
}

// Keep the event loop alive after posting: exiting on our own would race the
// result delivery against the exit notification. The parent kills this
// process once it receives the message (or on its timeout).
setInterval(() => {}, 60_000)

try {
  post({ ok: true, result: discoverBrowserImports({ browsers: discoveryScopeFromArgs(process.argv) }) })
} catch (error) {
  post({ ok: false, error: error instanceof Error ? error.message : String(error) })
}
import { parentPort as threadParentPort } from 'node:worker_threads'
