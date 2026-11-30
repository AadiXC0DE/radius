import { spawn } from 'node:child_process'

import { browserHarnessRpcRequest, type BrowserHarnessRpcEndpoint } from '@main/lib/browser-use/rpc.ts'
import {
  hasCloudHostBridge,
  registerCloudHostBridge,
  remoteScriptLine,
  type EnsureCloudHostOptions,
  type RemoteHost,
} from './host.ts'

export interface WorkerStdioBridgeInfo {
  socketPath: string
  tokenPath: string
  launcherPath: string
}

export interface WorkerCloudMacSnapshot {
  enabled: boolean
  hosts: RemoteHost[]
  stdioBridge: WorkerStdioBridgeInfo | null
}

const CLOUD_MAC_ENSURE_RPC_TIMEOUT_MS = 150_000

let installedWorkerBridge = false
let workerSnapshot: WorkerCloudMacSnapshot = {
  enabled: false,
  hosts: [],
  stdioBridge: null,
}

function isStdioBridgeInfo(value: unknown): value is WorkerStdioBridgeInfo {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.socketPath === 'string' && record.socketPath.length > 0
    && typeof record.tokenPath === 'string' && record.tokenPath.length > 0
    && typeof record.launcherPath === 'string' && record.launcherPath.length > 0
  )
}

function parseRemoteHosts(value: unknown): RemoteHost[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is RemoteHost => (
    Boolean(item)
    && typeof item === 'object'
    && typeof (item as RemoteHost).name === 'string'
    && typeof (item as RemoteHost).target === 'string'
  ))
}

function mergeHostIntoSnapshot(host: RemoteHost, hosts?: RemoteHost[]): void {
  if (hosts && hosts.length > 0) {
    workerSnapshot.hosts = hosts
  }
  const idx = workerSnapshot.hosts.findIndex((entry) => (
    (host.cloudVmId && entry.cloudVmId === host.cloudVmId) || entry.name === host.name
  ))
  if (idx >= 0) {
    workerSnapshot.hosts[idx] = host
  } else {
    workerSnapshot.hosts = [...workerSnapshot.hosts, host]
  }
}

/**
 * Bridges Cloud Mac operations from an external agent-harness worker process (such as
 * the Codex runner) back to Electron's main-process `CloudVmController` over the
 * authenticated loopback `browserHarnessRpc` server and UNIX-socket stdio bridge.
 *
 * No-op when running inside Electron's main process where the direct `CloudHostBridge`
 * is already registered.
 */
export async function syncWorkerCloudHostBridge(endpoint?: BrowserHarnessRpcEndpoint | null): Promise<void> {
  if (!endpoint) return
  if (hasCloudHostBridge() && !installedWorkerBridge) return

  let raw: unknown
  try {
    raw = await browserHarnessRpcRequest(endpoint, 'cloud_mac.snapshot', {}, null, 5_000)
  } catch {
    return
  }
  if (!raw || typeof raw !== 'object') return
  const data = raw as Record<string, unknown>
  workerSnapshot = {
    enabled: data.enabled === true,
    hosts: parseRemoteHosts(data.hosts),
    stdioBridge: isStdioBridgeInfo(data.stdioBridge) ? data.stdioBridge : null,
  }

  const requireStdioBridge = (): WorkerStdioBridgeInfo => {
    if (!workerSnapshot.stdioBridge) {
      throw new Error('Cloud Mac stdio bridge is not available in worker process.')
    }
    return workerSnapshot.stdioBridge
  }

  installedWorkerBridge = true
  registerCloudHostBridge({
    listCloudHosts: () => workerSnapshot.hosts,
    isCloudMacsEnabled: () => workerSnapshot.enabled,
    ensureCloudHost: async (options: EnsureCloudHostOptions = {}): Promise<RemoteHost> => {
      const response = await browserHarnessRpcRequest(
        endpoint,
        'cloud_mac.ensure',
        options,
        null,
        CLOUD_MAC_ENSURE_RPC_TIMEOUT_MS,
      )
      if (!response || typeof response !== 'object') {
        throw new Error('Could not provision Cloud Mac from main process.')
      }
      const record = response as Record<string, unknown>
      const host = record.host as RemoteHost | undefined
      if (!host || typeof host.name !== 'string' || typeof host.target !== 'string') {
        throw new Error('Main process returned an invalid Cloud Mac host.')
      }
      if (isStdioBridgeInfo(record.stdioBridge)) {
        workerSnapshot.stdioBridge = record.stdioBridge
      }
      mergeHostIntoSnapshot(host, parseRemoteHosts(record.hosts))
      return host
    },
    cloudHostCommand: (vmId: string, commandLine: string) => {
      const bridge = requireStdioBridge()
      return {
        program: bridge.launcherPath,
        args: [bridge.socketPath, bridge.tokenPath, vmId, commandLine],
      }
    },
    spawnCloudScript: (vmId: string, script: string, name: string, args: readonly string[]) => {
      const bridge = requireStdioBridge()
      return spawn(bridge.launcherPath, [bridge.socketPath, bridge.tokenPath, vmId, remoteScriptLine(script, name, args)], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    },
    onConversationHostChanged: (conversationId: string, host: RemoteHost | null) => {
      void browserHarnessRpcRequest(
        endpoint,
        'cloud_mac.conversation_host_changed',
        { conversationId, host },
        null,
        5_000,
      ).catch(() => {})
    },
  })
}

/** Test-only helper to clear worker bridge state between isolated unit tests. */
export function resetWorkerCloudHostBridgeForTests(): void {
  if (installedWorkerBridge) {
    registerCloudHostBridge(null)
  }
  installedWorkerBridge = false
  workerSnapshot = { enabled: false, hosts: [], stdioBridge: null }
}
