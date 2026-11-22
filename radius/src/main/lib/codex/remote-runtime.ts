import {
  resolveAgentRuntimeDownloadPlan,
  resolveAgentRuntimeInstallMetadata,
  type AgentRuntimeDownloadPlan,
} from '@main/lib/agent-runtime/binary-installer.ts'
import { findRemoteHost, prepareHost, type PinnedRuntimePlan, type RemoteHost } from '@main/lib/remote-macs/host.ts'

import { codexExecutableName, codexVendorTriple } from './binary.ts'
import type { CodexRemoteSpawn } from './remote-spawn.ts'

/**
 * Where a Codex conversation runs when that is not this Mac: one of the Macs
 * added with `radius machine add`, and a folder there.
 */
export interface CodexRemoteLocation {
  host: string
  cwd: string
}

/**
 * `name:/absolute/folder` in `RADIUS_CODEX_REMOTE_LOCATION` runs every Codex
 * turn of this app launch there. It is how the remote path is exercised until
 * a conversation can move itself.
 */
export function codexRemoteLocationFromEnv(env: NodeJS.ProcessEnv = process.env): CodexRemoteLocation | null {
  const value = env.RADIUS_CODEX_REMOTE_LOCATION?.trim()
  if (!value) return null
  const separator = value.indexOf(':')
  const host = separator > 0 ? value.slice(0, separator).trim() : ''
  const cwd = separator > 0 ? value.slice(separator + 1).trim() : ''
  return host && cwd.startsWith('/') ? { host, cwd } : null
}

/** Where the executable sits inside an installed Codex runtime for a kind of Mac. */
function executableInRuntime(arch: 'arm64' | 'x64'): string {
  return `package/vendor/${codexVendorTriple('darwin', arch)}/bin/${codexExecutableName('darwin')}`
}

/** The Codex this Radius pins, as another Mac needs it described to install and start it. */
export function codexPinnedRuntimePlan(): { plan: PinnedRuntimePlan; pinned: CodexRemoteSpawn['pinned'] } {
  const version = resolveAgentRuntimeInstallMetadata({ agentId: 'codex', platform: 'darwin' }).version
  const downloads: PinnedRuntimePlan['downloads'] = {}
  for (const arch of ['arm64', 'x64'] as const) {
    try {
      const download: AgentRuntimeDownloadPlan = resolveAgentRuntimeDownloadPlan({ agentId: 'codex', platform: 'darwin', arch })
      downloads[arch] = download
    } catch {
      // No pinned download for that architecture: a Mac of that kind needs Radius installed.
    }
  }
  const executable = {
    arm64: downloads.arm64?.executablePath ?? executableInRuntime('arm64'),
    x64: downloads.x64?.executablePath ?? executableInRuntime('x64'),
  }
  return {
    plan: { agentId: 'codex', label: 'Codex', version, executable: executable.arm64, downloads },
    pinned: { version, executable },
  }
}

export interface PrepareCodexRemoteDependencies {
  findHost?: (name: string) => RemoteHost | null
  prepareHost?: typeof prepareHost
  pinnedPlan?: typeof codexPinnedRuntimePlan
}

/**
 * Get the other Mac ready to run Codex and describe how to start it there:
 * it must be the Mac that was added, and have the pinned Codex in Radius's
 * runtime folder, installed now if it is not.
 */
export async function prepareCodexRemote(
  location: CodexRemoteLocation,
  dependencies: PrepareCodexRemoteDependencies = {},
): Promise<CodexRemoteSpawn> {
  const host = (dependencies.findHost ?? findRemoteHost)(location.host)
  if (!host) {
    throw new Error(`"${location.host}" is not one of this Mac's other Macs. Add it with: radius machine add <ssh-target>`)
  }
  const { plan, pinned } = (dependencies.pinnedPlan ?? codexPinnedRuntimePlan)()
  await (dependencies.prepareHost ?? prepareHost)(host, plan)
  return { host, cwd: location.cwd, pinned }
}
