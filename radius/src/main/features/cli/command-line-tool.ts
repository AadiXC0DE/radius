import { app, BrowserWindow, dialog, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron'
import { execFile, execFileSync } from 'node:child_process'
import { lstatSync, readlinkSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { promisify } from 'node:util'

import {
  getNativeSettingsPreferences,
  updateNativeSettingsPreferences,
} from '@main/features/settings/settings-preferences-store'
import { resolveBundledRadiusCliLauncherPath } from './radius-cli-paths.ts'
import {
  classifyRadiusCommandInstall,
  isRadiusOwnedCommandTarget,
  type RadiusCommandEntry,
  type RadiusCommandInstallStatus,
} from './command-line-tool-state.ts'

const execFileAsync = promisify(execFile)
export const RADIUS_COMMAND_INSTALL_PATH = '/usr/local/bin/radius'
export const RADIUS_COMMAND_PROMPT_VERSION = 1

function inspectInstallEntry(installPath: string): RadiusCommandEntry {
  try {
    const stat = lstatSync(installPath)
    if (!stat.isSymbolicLink()) return { kind: 'other' }
    const rawTarget = readlinkSync(installPath)
    return {
      kind: 'symlink',
      target: isAbsolute(rawTarget) ? resolve(rawTarget) : resolve(dirname(installPath), rawTarget),
      linkTarget: rawTarget,
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { kind: 'missing' }
    throw error
  }
}

function commandFromLoginShell(): string | undefined {
  try {
    const output = execFileSync('/bin/zsh', ['-lic', 'command -v radius'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return output || undefined
  } catch {
    return undefined
  }
}

export function inspectRadiusCommandInstall(): RadiusCommandInstallStatus {
  if (process.platform !== 'darwin' || !app.isPackaged) return { kind: 'unsupported' }
  const target = resolve(resolveBundledRadiusCliLauncherPath())
  return classifyRadiusCommandInstall({
    entry: inspectInstallEntry(RADIUS_COMMAND_INSTALL_PATH),
    installPath: RADIUS_COMMAND_INSTALL_PATH,
    resolvedCommand: commandFromLoginShell(),
    target,
  })
}

function shellQuote(value: string): string {
  if (!value || /[\0\r\n]/u.test(value)) throw new Error('Unsafe command-line tool path.')
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

async function runPrivilegedShell(command: string): Promise<void> {
  const script = `do shell script ${JSON.stringify(command)} with administrator privileges`
  await execFileAsync('/usr/bin/osascript', ['-e', script])
}

async function installRadiusCommand(status: Exclude<RadiusCommandInstallStatus, { kind: 'unsupported' | 'installed' }>): Promise<void> {
  const target = resolve(status.target)
  if (!isRadiusOwnedCommandTarget(target)) throw new Error('Refusing to install an invalid Radius command target.')
  const installPath = status.installPath
  const replace = status.kind === 'repairable'
    || (status.kind === 'conflict' && resolve(status.existingCommand) === resolve(installPath))
  const prepareInstallPath = status.kind === 'repairable'
    ? [
        `test "$(/usr/bin/readlink ${shellQuote(installPath)})" = ${shellQuote(status.existingLinkTarget)}`,
        `/bin/rm -f ${shellQuote(installPath)}`,
      ].join(' && ')
    : replace
      ? `/bin/rm -f ${shellQuote(installPath)}`
      : `if [ -e ${shellQuote(installPath)} ] || [ -L ${shellQuote(installPath)} ]; then exit 73; fi`
  const command = [
    `/usr/bin/install -d -m 755 ${shellQuote(dirname(installPath))}`,
    prepareInstallPath,
    `/bin/ln -s ${shellQuote(target)} ${shellQuote(installPath)}`,
  ].join(' && ')
  await runPrivilegedShell(command)
}

async function removeRadiusCommand(status: Extract<RadiusCommandInstallStatus, { kind: 'installed' | 'repairable' }>): Promise<void> {
  const expectedTarget = status.kind === 'installed' ? status.linkTarget : status.existingLinkTarget
  const command = [
    `test "$(/usr/bin/readlink ${shellQuote(status.installPath)})" = ${shellQuote(expectedTarget)}`,
    `/bin/rm -f ${shellQuote(status.installPath)}`,
  ].join(' && ')
  await runPrivilegedShell(command)
}

function focusedWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((window) => window.isVisible())
}

function showMessageBox(options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
  const parent = focusedWindow()
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
}

async function showResultError(error: unknown): Promise<void> {
  const detail = error instanceof Error ? error.message : String(error)
  if (/User canceled/u.test(detail)) return
  await showMessageBox({
    type: 'error',
    title: 'Radius Command Line Tool',
    message: 'Radius could not update the command line tool.',
    detail,
  })
}

export async function showRadiusCommandLineToolManager(): Promise<void> {
  try {
    const status = inspectRadiusCommandInstall()
    if (status.kind === 'unsupported') {
      await showMessageBox({
        type: 'info',
        title: 'Radius Command Line Tool',
        message: 'The command line tool installer is available in packaged Radius builds on macOS.',
      })
      return
    }

    if (status.kind === 'installed') {
      const result = await showMessageBox({
        type: 'info',
        title: 'Radius Command Line Tool',
        message: 'The Radius command line tool is installed.',
        detail: `${status.installPath} → ${status.target}`,
        buttons: ['Done', 'Remove'],
        defaultId: 0,
        cancelId: 0,
      })
      if (result.response === 1) await removeRadiusCommand(status)
      return
    }

    if (status.kind === 'repairable') {
      const result = await showMessageBox({
        type: 'warning',
        title: 'Radius Command Line Tool',
        message: 'The Radius command points to a different Radius application.',
        detail: `${status.installPath} → ${status.existingTarget}`,
        buttons: ['Repair', 'Remove', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      })
      if (result.response === 0) await installRadiusCommand(status)
      if (result.response === 1) await removeRadiusCommand(status)
      return
    }

    if (status.kind === 'conflict') {
      const result = await showMessageBox({
        type: 'warning',
        title: 'Radius Command Line Tool',
        message: 'Another radius command is already installed.',
        detail: `${status.existingCommand}\n\nRadius will preserve it unless you explicitly install the app-owned command.`,
        buttons: ['Keep Existing', 'Replace with Radius Command'],
        defaultId: 0,
        cancelId: 0,
      })
      if (result.response === 1) await installRadiusCommand(status)
      return
    }

    const result = await showMessageBox({
      type: 'info',
      title: 'Install Radius Command Line Tool',
      message: 'Install the radius command for Terminal and other shell applications?',
      detail: `${status.installPath} will point to the command bundled with this Radius application.`,
      buttons: ['Install', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
    })
    if (result.response === 0) await installRadiusCommand(status)
  } catch (error) {
    await showResultError(error)
  }
}

export async function maybePromptToInstallRadiusCommand(): Promise<void> {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  const preferences = getNativeSettingsPreferences()
  if (preferences.commandLineToolPromptVersion >= RADIUS_COMMAND_PROMPT_VERSION) return
  updateNativeSettingsPreferences({ commandLineToolPromptVersion: RADIUS_COMMAND_PROMPT_VERSION })

  const status = inspectRadiusCommandInstall()
  if (status.kind !== 'not-installed') return
  try {
    const result = await showMessageBox({
      type: 'info',
      title: 'Install Radius Command Line Tool',
      message: 'Use the radius command from any terminal.',
      detail: 'Radius terminals already include it. Installing adds an app-owned launcher at /usr/local/bin/radius.',
      buttons: ['Install', 'Not Now'],
      defaultId: 0,
      cancelId: 1,
    })
    if (result.response === 0) await installRadiusCommand(status)
  } catch (error) {
    await showResultError(error)
  }
}

export function scheduleRadiusCommandInstallPrompt(): void {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  void (async () => {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (focusedWindow()?.isVisible()) {
        await maybePromptToInstallRadiusCommand()
        return
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250))
    }
  })()
}
