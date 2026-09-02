import { execFile } from 'node:child_process'
import { basename, dirname, extname, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const RADIUS_MACOS_BUNDLE_IDENTIFIER = 'com.inspector.radiusbrowser'

type CommandResult = {
  stdout: string
}

export type MacOSDockCommandRunner = (
  executable: string,
  args: readonly string[],
) => Promise<CommandResult>

export type MacOSDockPinResult =
  | { status: 'skipped'; reason: 'not-macos' | 'not-packaged' | 'invalid-app-bundle' }
  | { status: 'already-pinned'; appBundlePath: string }
  | { status: 'pinned'; appBundlePath: string }
  | { status: 'failed'; appBundlePath: string }

async function runDockCommand(executable: string, args: readonly string[]): Promise<CommandResult> {
  const result = await execFileAsync(executable, [...args], {
    encoding: 'utf8',
    timeout: 5_000,
  })
  return { stdout: result.stdout }
}

export function resolveMacOSAppBundlePath(executablePath: string): string | null {
  const macOSDirectory = dirname(executablePath)
  if (basename(macOSDirectory) !== 'MacOS') return null

  const contentsDirectory = dirname(macOSDirectory)
  if (basename(contentsDirectory) !== 'Contents') return null

  const appBundlePath = dirname(contentsDirectory)
  return extname(appBundlePath).toLowerCase() === '.app' ? appBundlePath : null
}

function quoteOpenStepString(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

function appBundleUrl(appBundlePath: string): string {
  return pathToFileURL(appBundlePath.endsWith(sep) ? appBundlePath : `${appBundlePath}${sep}`).href
}

export function dockPersistentAppsContainsApp(
  persistentApps: string,
  bundleIdentifier: string,
  appBundlePath: string,
): boolean {
  const bundleIdentifierEntry = `"bundle-identifier" = ${quoteOpenStepString(bundleIdentifier)};`
  const appUrlEntry = `"_CFURLString" = ${quoteOpenStepString(appBundleUrl(appBundlePath))};`
  return persistentApps.includes(bundleIdentifierEntry) || persistentApps.includes(appUrlEntry)
}

export function createDockPersistentAppValue(
  appBundlePath: string,
  bundleIdentifier: string,
  appName: string,
): string {
  return [
    '{"tile-data"={',
    `"bundle-identifier"=${quoteOpenStepString(bundleIdentifier)};`,
    '"file-data"={',
    `"_CFURLString"=${quoteOpenStepString(appBundleUrl(appBundlePath))};`,
    '"_CFURLStringType"=15;',
    '};',
    `"file-label"=${quoteOpenStepString(appName)};`,
    '};"tile-type"="file-tile";}',
  ].join('')
}

function commandErrorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const commandError = error as Error & { stderr?: string | Buffer; stdout?: string | Buffer }
  return [commandError.stderr, commandError.stdout, error.message]
    .filter(Boolean)
    .map(String)
    .join('\n')
}

export function isMissingDockPersistentAppsError(error: unknown): boolean {
  return commandErrorText(error).includes(
    'The domain/default pair of (com.apple.dock, persistent-apps) does not exist',
  )
}

export async function ensureMacOSDockPin(options: {
  isPackaged: boolean
  executablePath: string
  platform?: NodeJS.Platform
  bundleIdentifier?: string
  appName?: string
  runCommand?: MacOSDockCommandRunner
}): Promise<MacOSDockPinResult> {
  const platform = options.platform ?? process.platform
  if (platform !== 'darwin') return { status: 'skipped', reason: 'not-macos' }
  if (!options.isPackaged) return { status: 'skipped', reason: 'not-packaged' }

  const appBundlePath = resolveMacOSAppBundlePath(options.executablePath)
  if (!appBundlePath) return { status: 'skipped', reason: 'invalid-app-bundle' }

  const bundleIdentifier = options.bundleIdentifier ?? RADIUS_MACOS_BUNDLE_IDENTIFIER
  const appName = options.appName ?? 'Radius'
  const runCommand = options.runCommand ?? runDockCommand
  let persistentApps = ''
  try {
    const result = await runCommand('/usr/bin/defaults', [
      'read',
      'com.apple.dock',
      'persistent-apps',
    ])
    persistentApps = result.stdout
  } catch (error) {
    if (!isMissingDockPersistentAppsError(error)) return { status: 'failed', appBundlePath }
  }
  if (dockPersistentAppsContainsApp(persistentApps, bundleIdentifier, appBundlePath)) {
    return { status: 'already-pinned', appBundlePath }
  }

  try {
    await runCommand('/usr/bin/defaults', [
      'write',
      'com.apple.dock',
      'persistent-apps',
      '-array-add',
      createDockPersistentAppValue(appBundlePath, bundleIdentifier, appName),
    ])
    await runCommand('/usr/bin/killall', ['Dock'])
    return { status: 'pinned', appBundlePath }
  } catch {
    return { status: 'failed', appBundlePath }
  }
}
