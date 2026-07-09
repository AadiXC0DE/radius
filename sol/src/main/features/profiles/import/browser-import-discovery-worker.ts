import type { DiscoverBrowserImportsResult } from '@shared/profiles/contracts'

import { discoverBrowserImports } from './browser-import-discovery.ts'

export type BrowserImportDiscoveryWorkerMessage =
  | { ok: true; result: DiscoverBrowserImportsResult }
  | { ok: false; error: string }

// Utility-process entry: runs the synchronous browser-import discovery scan
// (profile-directory sweeps plus execFileSync probes into sqlite3, osascript,
// and python) without blocking the Electron main process. Posts a single
// message; the parent kills the process after receiving it. See
// browser-import-discovery-background.ts for the parent side.
// This repo's Electron typings don't augment NodeJS.Process with the
// utility-process `parentPort`, so type it structurally.
type UtilityProcessGlobal = NodeJS.Process & {
  parentPort?: { postMessage(message: unknown): void }
}

function post(message: BrowserImportDiscoveryWorkerMessage): void {
  ;(process as UtilityProcessGlobal).parentPort?.postMessage(message)
}

try {
  post({ ok: true, result: discoverBrowserImports() })
} catch (error) {
  post({ ok: false, error: error instanceof Error ? error.message : String(error) })
}
