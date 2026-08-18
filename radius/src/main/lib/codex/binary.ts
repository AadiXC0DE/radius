import { existsSync as nodeExistsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface CodexBinaryResolutionRuntime {
  resourcesPath?: string
  cwd?: string
  moduleUrl?: string
  platform?: NodeJS.Platform
  arch?: string
  existsSync?: (filePath: string) => boolean
}

export function codexExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'codex.exe' : 'codex'
}

export function codexVendorTriple(platform: NodeJS.Platform, arch: string): string | null {
  const key = `${platform}-${arch}`
  switch (key) {
    case 'darwin-arm64':
      return 'aarch64-apple-darwin'
    case 'darwin-x64':
      return 'x86_64-apple-darwin'
    case 'linux-arm64':
      return 'aarch64-unknown-linux-musl'
    case 'linux-x64':
      return 'x86_64-unknown-linux-musl'
    case 'win32-arm64':
      return 'aarch64-pc-windows-msvc'
    case 'win32-x64':
      return 'x86_64-pc-windows-msvc'
    default:
      return null
  }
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

function devResourceRoots(runtime: CodexBinaryResolutionRuntime): string[] {
  const cwd = runtime.cwd ?? defaultCwd()
  return unique([
    path.join(cwd, 'resources'),
    path.join(cwd, 'radius', 'resources'),
    resourcesPathBesideRadiusModule(runtime.moduleUrl ?? import.meta.url) ?? '',
  ])
}

export function getBundledCodexCandidatePaths(
  runtime: CodexBinaryResolutionRuntime = {},
): string[] {
  const platform = runtime.platform ?? process.platform
  const arch = runtime.arch ?? process.arch
  const executableName = codexExecutableName(platform)
  const vendorTriple = codexVendorTriple(platform, arch)
  if (!vendorTriple) return []
  const resourceRoots = unique([
    runtime.resourcesPath ?? defaultResourcesPath() ?? '',
    ...devResourceRoots(runtime),
  ])

  const platformArch = `${platform}-${arch}`
  return unique(resourceRoots.flatMap((root) => [
    path.join(root, 'codex', platformArch, 'vendor', vendorTriple, 'bin', executableName),
    path.join(root, 'app.asar.unpacked', 'codex', platformArch, 'vendor', vendorTriple, 'bin', executableName),
  ]))
}

export function resolveBundledCodexPath(
  runtime: CodexBinaryResolutionRuntime = {},
): string | null {
  const existsSync = runtime.existsSync ?? nodeExistsSync
  return getBundledCodexCandidatePaths(runtime).find((candidate) => existsSync(candidate)) ?? null
}

export function resolveCodexAppServerCommand(
  runtime: CodexBinaryResolutionRuntime = {},
): string | null {
  return resolveBundledCodexPath(runtime)
}

export function requireCodexAppServerCommand(
  runtime: CodexBinaryResolutionRuntime = {},
): string {
  const command = resolveCodexAppServerCommand(runtime)
  if (command) return command
  throw new Error(
    'Bundled Codex app-server binary was not found. Expected Radius to stage or ship Codex under resources/codex. In dev, run `pnpm stage:codex-runtime` from radius/.',
  )
}
