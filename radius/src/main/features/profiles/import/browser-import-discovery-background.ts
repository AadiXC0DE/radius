import { existsSync } from 'node:fs'
import path from 'node:path'

import { utilityProcess } from 'electron'

import type { DiscoverBrowserImportsResult } from '@shared/profiles/contracts'

import { discoverBrowserImports } from './browser-import-discovery.ts'
import type { BrowserImportDiscoveryWorkerMessage } from './browser-import-discovery-worker.ts'

// Discovery's own subprocess probes are individually time-bounded, so a
// healthy scan always terminates well under this; the ceiling only guards
// against a wedged utility process.
const DISCOVERY_WORKER_TIMEOUT_MS = 60_000

let inFlightDiscovery: Promise<DiscoverBrowserImportsResult> | null = null

/**
 * Runs `discoverBrowserImports()` in a utility process so its synchronous
 * filesystem sweep and execFileSync probes (sqlite3, osascript, python) never
 * block the main-process event loop. Concurrent callers share one scan;
 * results are not cached beyond the in-flight call.
 */
export function discoverBrowserImportsInBackground(): Promise<DiscoverBrowserImportsResult> {
  if (inFlightDiscovery) return inFlightDiscovery
  const scan = runDiscoveryWorker().finally(() => {
    inFlightDiscovery = null
  })
  inFlightDiscovery = scan
  return scan
}

function discoveryWorkerEntryPath(): string {
  // The worker entry is emitted next to the main bundle (`out/main`). When
  // this module is code-split, `__dirname` is `out/main/chunks`, so probe the
  // parent directory too.
  const candidates = [
    path.join(__dirname, 'browser-import-discovery-worker.js'),
    path.join(__dirname, '..', 'browser-import-discovery-worker.js'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]
}

function runDiscoveryWorker(): Promise<DiscoverBrowserImportsResult> {
  let worker: ReturnType<typeof utilityProcess.fork>
  try {
    worker = utilityProcess.fork(discoveryWorkerEntryPath(), [], {
      serviceName: 'browser-import-discovery',
    })
  } catch (error) {
    // Blocking, but correct — same behavior discovery callers had before the
    // scan moved off the main process.
    console.warn('[browser-import] discovery worker failed to spawn, scanning in-process:', error)
    return Promise.resolve(discoverBrowserImports())
  }

  return new Promise<DiscoverBrowserImportsResult>((resolve, reject) => {
    let settled = false
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      finish()
    }
    const timer = setTimeout(() => {
      settle(() => {
        worker.kill()
        reject(new Error(`Browser import discovery timed out after ${DISCOVERY_WORKER_TIMEOUT_MS}ms.`))
      })
    }, DISCOVERY_WORKER_TIMEOUT_MS)

    worker.once('message', (message: BrowserImportDiscoveryWorkerMessage) => {
      settle(() => {
        worker.kill()
        if (message.ok) resolve(message.result)
        else reject(new Error(message.error))
      })
    })
    worker.once('exit', (code) => {
      // A result posted just before the worker died may already be queued
      // behind this event; let it dispatch first before failing the scan.
      setImmediate(() => {
        settle(() => {
          reject(new Error(`Browser import discovery worker exited with code ${code} before returning a result.`))
        })
      })
    })
  })
}
