import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { BrowserWindow, dialog, nativeTheme, type WebContents } from 'electron'

import type {
  BrowserShellCreateWorktreeResponse,
  BrowserShellCreateWorktreeWithDialogRequest,
  BrowserShellDeleteWorktreeResponse,
  BrowserShellDeleteWorktreeWithConfirmationRequest,
} from '@shared/worktrees/contracts'
import {
  getNativeWorktreeDeleteDialogBridge,
  type WorktreeCreateDialogPayload,
  type WorktreeDeleteDialogPayload,
} from './native-worktree-delete-dialog-bridge'

interface WorktreeNativeDialogOptions {
  title: string
  detail: string
  primaryLabel: string
  primaryKind?: 'danger' | 'primary'
  cancelLabel?: string
}

interface WorktreeNativeInputDialogOptions extends WorktreeNativeDialogOptions {
  defaultValue: string
  validationMessage?: string
}

const execFileAsync = promisify(execFile)
const MACOS_INPUT_CANCEL_SENTINEL = '__RADIUS_WORKTREE_CREATE_DIALOG_CANCELLED_85B3D3E0__'
const MACOS_INPUT_FALLBACK_SCRIPT = `
on run argv
  set dialogTitle to item 1 of argv
  set dialogDetail to item 2 of argv
  set defaultValue to item 3 of argv
  set primaryLabel to item 4 of argv
  set cancelLabel to item 5 of argv
  try
    set response to display dialog dialogDetail default answer defaultValue buttons {cancelLabel, primaryLabel} default button primaryLabel cancel button cancelLabel with title dialogTitle
    return text returned of response
  on error number -128
    return "${MACOS_INPUT_CANCEL_SENTINEL}"
  end try
end run
`

export function dialogParentForSender(sender: WebContents): BrowserWindow | undefined {
  const sourceWindow = BrowserWindow.fromWebContents(sender)
  return sourceWindow && !sourceWindow.isDestroyed() ? sourceWindow : undefined
}

function normalizeDialogLabel(value: string | null | undefined): string {
  return value?.trim().replace(/\s+/g, ' ') || 'this worktree'
}

function worktreeDialogPayload(options: WorktreeNativeDialogOptions): WorktreeDeleteDialogPayload {
  return {
    title: options.title,
    detail: options.detail,
    primaryLabel: options.primaryLabel,
    primaryKind: options.primaryKind ?? 'primary',
    ...(options.cancelLabel ? { cancelLabel: options.cancelLabel } : {}),
    appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  }
}

function worktreeInputDialogPayload(options: WorktreeNativeInputDialogOptions): WorktreeCreateDialogPayload {
  return {
    ...worktreeDialogPayload(options),
    defaultValue: options.defaultValue,
    ...(options.validationMessage ? { validationMessage: options.validationMessage } : {}),
  }
}

async function showElectronFallbackDialog(
  parent: BrowserWindow | undefined,
  options: WorktreeNativeDialogOptions,
): Promise<boolean> {
  const hasCancel = Boolean(options.cancelLabel)
  const buttons = hasCancel
    ? [options.cancelLabel ?? 'Cancel', options.primaryLabel]
    : [options.primaryLabel]
  const response = await dialog.showMessageBox(parent, {
    type: options.primaryKind === 'danger' ? 'warning' : 'none',
    title: options.title,
    message: options.title,
    detail: options.detail,
    buttons,
    defaultId: hasCancel ? 0 : 0,
    cancelId: hasCancel ? 0 : 0,
    noLink: true,
  })
  return hasCancel ? response.response === 1 : true
}

async function showElectronFallbackUnavailableDialog(
  parent: BrowserWindow | undefined,
  title: string,
): Promise<void> {
  await showElectronFallbackDialog(parent, {
    title,
    detail: 'Radius could not load the native worktree dialog.',
    primaryLabel: 'OK',
    primaryKind: 'primary',
  })
}

async function showMacOsInputFallbackDialog(
  parent: BrowserWindow | undefined,
  options: WorktreeNativeInputDialogOptions,
): Promise<string | null> {
  if (process.platform !== 'darwin') {
    await showElectronFallbackUnavailableDialog(parent, options.title)
    return null
  }
  if (parent && !parent.isDestroyed()) {
    parent.focus()
  }

  try {
    const { stdout } = await execFileAsync('/usr/bin/osascript', [
      '-e',
      MACOS_INPUT_FALLBACK_SCRIPT,
      options.title,
      options.detail,
      options.defaultValue,
      options.primaryLabel,
      options.cancelLabel ?? 'Cancel',
    ], {
      maxBuffer: 8192,
      timeout: 120_000,
    })
    const value = stdout.replace(/\r?\n$/, '')
    if (value === MACOS_INPUT_CANCEL_SENTINEL) return null
    const label = value.trim().replace(/\s+/g, ' ')
    return label.length > 0 ? label : null
  } catch {
    await showElectronFallbackUnavailableDialog(parent, options.title)
    return null
  }
}

async function showWorktreeNativeDialog(
  parent: BrowserWindow | undefined,
  options: WorktreeNativeDialogOptions,
): Promise<boolean> {
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (!parent || parent.isDestroyed() || !bridge.isAvailable()) {
    return showElectronFallbackDialog(parent, options)
  }

  const decision = await bridge.showWorktreeDeleteDialog(
    `worktree-delete-dialog-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    parent.getNativeWindowHandle(),
    worktreeDialogPayload(options),
  )
  return decision === 'accept'
}

async function showWorktreeNativeInputDialog(
  parent: BrowserWindow | undefined,
  options: WorktreeNativeInputDialogOptions,
): Promise<string | null> {
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (!parent || parent.isDestroyed() || !bridge.isAvailable()) {
    return showMacOsInputFallbackDialog(parent, options)
  }

  const result = await bridge.showWorktreeCreateDialog(
    `worktree-create-dialog-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    parent.getNativeWindowHandle(),
    worktreeInputDialogPayload(options),
  )
  if (result.decision !== 'accept') return null
  const value = result.value.trim()
  return value.length > 0 ? value : null
}

export async function promptNativeWorktreeCreate(
  parent: BrowserWindow | undefined,
  request: BrowserShellCreateWorktreeWithDialogRequest,
): Promise<string | null> {
  return showWorktreeNativeInputDialog(parent, {
    title: 'Create worktree and save as a project',
    detail: 'Create a new git worktree from the project\'s configured base, add it as a project, and keep it until you remove it',
    defaultValue: normalizeDialogLabel(request.defaultLabel),
    validationMessage: 'Worktree name is required.',
    primaryLabel: 'Create',
    primaryKind: 'primary',
    cancelLabel: 'Cancel',
  })
}

export async function confirmNativeWorktreeDelete(
  parent: BrowserWindow | undefined,
  request: BrowserShellDeleteWorktreeWithConfirmationRequest,
): Promise<boolean> {
  const label = normalizeDialogLabel(request.label)
  return showWorktreeNativeDialog(parent, {
    title: 'Delete worktree?',
    detail: `This permanently removes the worktree "${label}" and its files from disk, including any uncommitted changes. This cannot be undone.`,
    primaryLabel: 'Delete',
    primaryKind: 'danger',
    cancelLabel: 'Cancel',
  })
}

export async function showNativeWorktreeCreateError(
  parent: BrowserWindow | undefined,
  response: Extract<BrowserShellCreateWorktreeResponse, { success: false }>,
): Promise<void> {
  await showWorktreeNativeDialog(parent, {
    title: 'Unable to create worktree',
    detail: response.error || 'Radius could not create this worktree.',
    primaryLabel: 'OK',
    primaryKind: 'primary',
  })
}

export async function showNativeWorktreeDeleteError(
  parent: BrowserWindow | undefined,
  response: Extract<BrowserShellDeleteWorktreeResponse, { success: false }>,
): Promise<void> {
  await showWorktreeNativeDialog(parent, {
    title: 'Unable to delete worktree',
    detail: response.error || 'Radius could not delete this worktree.',
    primaryLabel: 'OK',
    primaryKind: 'primary',
  })
}
