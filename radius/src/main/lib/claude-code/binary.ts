import { existsSync as nodeExistsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ensureAgentRuntimeExecutable,
  resolveAgentRuntimeInstallMetadata,
  resolveInstalledAgentRuntimeExecutable,
} from '@main/lib/agent-runtime/binary-installer.ts'

export interface ClaudeCodeBinaryResolutionRuntime {
  resourcesPath?: string
  cwd?: string
  moduleUrl?: string
  platform?: NodeJS.Platform
  arch?: string
  manifestPath?: string
  runtimeRoot?: string
  existsSync?: (filePath: string) => boolean
}

/**
 * The `@anthropic-ai/claude-agent-sdk-<slug>` optional dependency that ships the
 * native `claude` CLI binary for the given platform/arch. Radius prefers glibc on
 * Linux to match the Electron runtime.
 */
export function claudeCodePlatformSlug(platform: NodeJS.Platform, arch: string): string | null {
  const key = `${platform}-${arch}`
  switch (key) {
    case 'darwin-arm64':
      return 'darwin-arm64'
    case 'darwin-x64':
      return 'darwin-x64'
    case 'linux-arm64':
      return 'linux-arm64'
    case 'linux-x64':
      return 'linux-x64'
    case 'win32-arm64':
      return 'win32-arm64'
    case 'win32-x64':
      return 'win32-x64'
    default:
      return null
  }
}

export function claudeCodeExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'claude.exe' : 'claude'
}

export function claudeCodePlatformPackage(platform: NodeJS.Platform, arch: string): string | null {
  const slug = claudeCodePlatformSlug(platform, arch)
  return slug ? `@anthropic-ai/claude-agent-sdk-${slug}` : null
}

function unique(items: readonly string[]): string[] {
  return [...new Set(items.filter((item) => item.trim().length > 0))]
}

function defaultResourcesPath(): string | undefined {
  return (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
}

function defaultCwd(): string {
  return process.cwd()
}

function resourcesPathBesideRadiusModule(moduleUrl: string): string | undefined {
  try {
    return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..', '..', '..', '..', 'resources')
  } catch {
    return undefined
  }
}

function devResourceRoots(runtime: ClaudeCodeBinaryResolutionRuntime): string[] {
  const cwd = runtime.cwd ?? defaultCwd()
  return unique([
    path.join(cwd, 'resources'),
    path.join(cwd, 'radius', 'resources'),
    resourcesPathBesideRadiusModule(runtime.moduleUrl ?? import.meta.url) ?? '',
  ])
}

/** Candidate paths for a Radius-staged copy of the native `claude` binary. */
export function getStagedClaudeCodeCandidatePaths(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): string[] {
  const platform = runtime.platform ?? process.platform
  const arch = runtime.arch ?? process.arch
  const slug = claudeCodePlatformSlug(platform, arch)
  if (!slug) return []
  const executableName = claudeCodeExecutableName(platform)
  const resourceRoots = unique([
    runtime.resourcesPath ?? defaultResourcesPath() ?? '',
    ...devResourceRoots(runtime),
  ])
  return unique(resourceRoots.flatMap((root) => [
    path.join(root, 'claude-code', slug, executableName),
    path.join(root, 'app.asar.unpacked', 'claude-code', slug, executableName),
  ]))
}

/**
 * Resolve the native `claude` CLI binary shipped by the Claude Agent SDK. Prefers
 * a Radius-staged copy (packaged app / `pnpm stage:claude-code-runtime`), then falls
 * back to the installed `@anthropic-ai/claude-agent-sdk-<slug>` package (dev).
 */
export function resolveBundledClaudeCodePath(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): string | null {
  const existsSync = runtime.existsSync ?? nodeExistsSync
  const staged = getStagedClaudeCodeCandidatePaths(runtime).find((candidate) => existsSync(candidate))
  if (staged) return staged

  const platform = runtime.platform ?? process.platform
  const arch = runtime.arch ?? process.arch
  const packageName = claudeCodePlatformPackage(platform, arch)
  if (!packageName) return null
  const executableName = claudeCodeExecutableName(platform)
  try {
    const require = createRequire(runtime.moduleUrl ?? import.meta.url)
    // Electron resolves unpacked package files through the virtual ASAR path.
    // Native launchers (including node-pty) need the physical executable path.
    const resolved = require.resolve(`${packageName}/${executableName}`)
      .replace(/\.asar([\\/])/u, '.asar.unpacked$1')
    if (existsSync(resolved)) return resolved
  } catch {
    // Fall through to null when the optional platform package is not installed.
  }
  return null
}

export async function resolveAvailableClaudeCodePath(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): Promise<string | null> {
  const bundled = resolveBundledClaudeCodePath(runtime)
  if (bundled) return bundled
  const platform = runtime.platform ?? process.platform
  const arch = runtime.arch ?? process.arch
  try {
    return await resolveInstalledAgentRuntimeExecutable({
      agentId: 'claude-code',
      platform,
      arch,
      cwd: runtime.cwd,
      resourcesPath: runtime.resourcesPath,
      manifestPath: runtime.manifestPath,
      runtimeRoot: runtime.runtimeRoot,
      existsSync: runtime.existsSync,
    })
  } catch {
    return null
  }
}

export function requireClaudeCodeExecutable(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): string {
  const command = resolveBundledClaudeCodePath(runtime)
  if (command) return command
  throw new Error(
    'Claude Code is not installed. Radius installs the pinned runtime on first use; in dev, run `pnpm stage:claude-code-runtime` from radius/.',
  )
}

export async function ensureClaudeCodeExecutable(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): Promise<string> {
  const existing = await resolveAvailableClaudeCodePath(runtime)
  if (existing) return existing
  return await ensureAgentRuntimeExecutable({
    agentId: 'claude-code',
    platform: runtime.platform,
    arch: runtime.arch,
    cwd: runtime.cwd,
    resourcesPath: runtime.resourcesPath,
    manifestPath: runtime.manifestPath,
    runtimeRoot: runtime.runtimeRoot,
  })
}

/**
 * The Claude Code release this Radius pins and where its executable sits
 * inside an installed runtime (`<runtime root>/claude-code/<version>/<target>/`).
 * Another Mac's Radius installs the same layout, so this names the runtime to
 * run there.
 */
export function pinnedClaudeCodeRuntime(
  runtime: ClaudeCodeBinaryResolutionRuntime = {},
): { version: string; executable: string } {
  const install = resolveAgentRuntimeInstallMetadata({
    agentId: 'claude-code',
    platform: runtime.platform,
    arch: runtime.arch,
    cwd: runtime.cwd,
    resourcesPath: runtime.resourcesPath,
    manifestPath: runtime.manifestPath,
    runtimeRoot: runtime.runtimeRoot,
  })
  return {
    version: install.version,
    executable: path.relative(install.installDirectory, install.executablePath).split(path.sep).join('/'),
  }
}
