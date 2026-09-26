import { loadNativeModule } from '@main/lib/native/load-native-module'

export type WorktreeDeleteDialogDecision = 'accept' | 'secondary' | 'cancel' | 'dismiss'
export type WorktreeDeleteDialogShowResult =
  | WorktreeDeleteDialogDecision
  | 'show-failed'
export type ExtensionInstallDialogDecision =
  | WorktreeDeleteDialogDecision
  | 'show-failed'

export type NativeDialogViewportBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type NativeDialogPresentationScope = 'page' | 'window'

export type WorktreeDeleteDialogPayload = {
  title: string
  detail: string
  primaryLabel: string
  primaryKind?: 'danger' | 'primary'
  secondaryLabel?: string
  secondaryHelp?: string
  technicalDetails?: string
  technicalDetailsInitiallyExpanded?: boolean
  technicalDetailsCopyLabel?: string
  cancelLabel?: string
  appearance?: 'light' | 'dark'
  acceptsReturnKey?: boolean
  trapsFocus?: boolean
  dismissesOnOutsideClick?: boolean
  dialogStyle?: 'bookmark-address' | 'settings-modal'
  presentationScope?: NativeDialogPresentationScope
  pageViewportBounds?: NativeDialogViewportBounds
  keyboardActive?: boolean
  defaultAction?: 'primary' | 'cancel' | 'secondary'
}

export type NativeBrowserDialogPayload = WorktreeDeleteDialogPayload & {
  fields?: Array<{ id: string; label: string; secure?: boolean; value?: string; placeholder?: string }>
  choices?: Array<{ id: string; label: string }>
  selectedId?: string
  checkboxLabel?: string
  checkboxChecked?: boolean
  primaryEnabled?: boolean
}

export type NativeBrowserDialogResult = {
  decision: WorktreeDeleteDialogDecision | 'show-failed'
  values?: Record<string, string>
  selectedId?: string
  checkboxChecked?: boolean
}

export type WorktreeCreateDialogPayload = WorktreeDeleteDialogPayload & {
  defaultValue: string
  validationMessage?: string
  placeholder?: string
  allowEmptyValue?: boolean
}

export type WorktreeCreateDialogResult =
  | {
      decision: 'accept'
      value: string
    }
  | {
      decision: 'cancel' | 'dismiss'
      value?: string
    }

export type WorktreeCreateDialogShowResult =
  | WorktreeCreateDialogResult
  | { decision: 'show-failed' }

export type ExtensionInstallDialogPayload = WorktreeDeleteDialogPayload & {
  appIconDataUrl?: string
  extensionIconDataUrl?: string
  permissions?: string[]
}

type NativeWorktreeDeleteDialogModule = {
  showBrowserDialog?: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  showWorktreeDeleteDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
    onFocusRequested?: () => void,
  ) => boolean
  hideWorktreeDeleteDialog: (promptId: string) => boolean
  showWorktreeCreateDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
    onFocusRequested?: () => void,
  ) => boolean
  setWorktreeDialogVisible?: (promptId: string, visible: boolean) => boolean
  setWorktreeDialogKeyboardActive?: (promptId: string, active: boolean) => boolean
  setWorktreeDialogBounds?: (promptId: string, payloadJson: string) => boolean
  hideWorktreeCreateDialog: (promptId: string) => boolean
  showExtensionInstallDialog?: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
    onFocusRequested?: () => void,
  ) => boolean
  hideExtensionInstallDialog?: (promptId: string) => boolean
}

export type NativeWorktreeDeleteDialogBridge = {
  isBrowserDialogAvailable: () => boolean
  showBrowserDialog: (promptId: string, handle: Buffer, payload: NativeBrowserDialogPayload) => Promise<NativeBrowserDialogResult>
  isAvailable: () => boolean
  isExtensionInstallAvailable: () => boolean
  showWorktreeDeleteDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeDeleteDialogPayload,
    onFocusRequested?: () => void,
  ) => Promise<WorktreeDeleteDialogDecision>
  showWorktreeDeleteDialogWithShowFailure: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeDeleteDialogPayload,
    onFocusRequested?: () => void,
  ) => Promise<WorktreeDeleteDialogShowResult>
  hideWorktreeDeleteDialog: (promptId: string) => boolean
  setWorktreeDialogVisible: (promptId: string, visible: boolean) => boolean
  setWorktreeDialogKeyboardActive: (promptId: string, active: boolean) => boolean
  setWorktreeDialogBounds: (
    promptId: string,
    bounds: NativeDialogViewportBounds,
  ) => boolean
  showWorktreeCreateDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeCreateDialogPayload,
    onFocusRequested?: () => void,
  ) => Promise<WorktreeCreateDialogResult>
  showWorktreeCreateDialogWithShowFailure: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeCreateDialogPayload,
    onFocusRequested?: () => void,
  ) => Promise<WorktreeCreateDialogShowResult>
  hideWorktreeCreateDialog: (promptId: string) => boolean
  showExtensionInstallDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: ExtensionInstallDialogPayload,
  ) => Promise<ExtensionInstallDialogDecision>
  hideExtensionInstallDialog: (promptId: string) => boolean
}

function normalizeDecision(decision: string): WorktreeDeleteDialogDecision {
  if (
    decision === 'accept' ||
    decision === 'secondary' ||
    decision === 'cancel'
  ) return decision
  return 'dismiss'
}

function normalizeCreateResult(resultJson: string): WorktreeCreateDialogResult {
  try {
    const parsed = JSON.parse(resultJson) as { decision?: unknown; value?: unknown }
    const decision = parsed.decision === 'accept' || parsed.decision === 'cancel'
      ? parsed.decision
      : 'dismiss'
    if (decision === 'accept') {
      return {
        decision,
        value: typeof parsed.value === 'string' ? parsed.value : '',
      }
    }
    return {
      decision,
      ...(typeof parsed.value === 'string' ? { value: parsed.value } : {}),
    }
  } catch {
    return { decision: 'dismiss' }
  }
}

export function getNativeWorktreeDeleteDialogBridge(): NativeWorktreeDeleteDialogBridge {
  const module = loadNativeModule<NativeWorktreeDeleteDialogModule>(
    'macos-worktree-delete-dialog',
    'worktree_delete_dialog_bridge.node',
  )

  return {
    isBrowserDialogAvailable: () => Boolean(module?.showBrowserDialog),
    showBrowserDialog: async (promptId, handle, payload) => {
      if (!module?.showBrowserDialog) return { decision: 'show-failed' }
      return new Promise<NativeBrowserDialogResult>((resolve) => {
        const ok = module.showBrowserDialog?.(promptId, handle, JSON.stringify({
          ...payload, dialogKind: 'form', resultFormat: 'json', dialogStyle: 'settings-modal',
        }), (json) => {
          try {
            const raw = JSON.parse(json) as Record<string, unknown>
            const values = raw.values && typeof raw.values === 'object'
              ? Object.fromEntries(Object.entries(raw.values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
              : undefined
            resolve({
              decision: normalizeDecision(String(raw.decision)),
              ...(raw.decision === 'accept' ? { values } : {}),
              ...(typeof raw.selectedId === 'string' && raw.decision === 'accept' ? { selectedId: raw.selectedId } : {}),
              checkboxChecked: raw.checkboxChecked === true,
            })
          } catch { resolve({ decision: 'dismiss' }) }
        })
        if (!ok) resolve({ decision: 'show-failed' })
      })
    },
    isAvailable: () => Boolean(module),
    isExtensionInstallAvailable: () =>
      Boolean(module?.showExtensionInstallDialog),
    showWorktreeDeleteDialog: async (
      promptId,
      sourceWindowHandle,
      payload,
      onFocusRequested,
    ) => {
      if (!module) return 'dismiss'

      return await new Promise<WorktreeDeleteDialogDecision>((resolve) => {
        let resolved = false
        const settle = (decision: WorktreeDeleteDialogDecision) => {
          if (resolved) return
          resolved = true
          resolve(decision)
        }

        const ok = module.showWorktreeDeleteDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (decision: string) => {
            settle(normalizeDecision(decision))
          },
          onFocusRequested,
        )
        if (!ok) settle('dismiss')
      })
    },
    showWorktreeDeleteDialogWithShowFailure: async (
      promptId,
      sourceWindowHandle,
      payload,
      onFocusRequested,
    ) => {
      if (!module) return 'show-failed'

      return await new Promise<WorktreeDeleteDialogShowResult>((resolve) => {
        let resolved = false
        const settle = (decision: WorktreeDeleteDialogShowResult) => {
          if (resolved) return
          resolved = true
          resolve(decision)
        }

        const ok = module.showWorktreeDeleteDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (decision: string) => {
            settle(normalizeDecision(decision))
          },
          onFocusRequested,
        )
        if (!ok) settle('show-failed')
      })
    },
    hideWorktreeDeleteDialog: (promptId) =>
      Boolean(module?.hideWorktreeDeleteDialog(promptId)),
    setWorktreeDialogVisible: (promptId, visible) =>
      Boolean(module?.setWorktreeDialogVisible?.(promptId, visible)),
    setWorktreeDialogKeyboardActive: (promptId, active) =>
      Boolean(module?.setWorktreeDialogKeyboardActive?.(promptId, active)),
    setWorktreeDialogBounds: (promptId, bounds) =>
      Boolean(module?.setWorktreeDialogBounds?.(
        promptId,
        JSON.stringify({
          presentationScope: 'page',
          pageViewportBounds: bounds,
        }),
      )),
    showWorktreeCreateDialog: async (
      promptId,
      sourceWindowHandle,
      payload,
      onFocusRequested,
    ) => {
      if (!module) return { decision: 'dismiss' }

      return await new Promise<WorktreeCreateDialogResult>((resolve) => {
        let resolved = false
        const settle = (result: WorktreeCreateDialogResult) => {
          if (resolved) return
          resolved = true
          resolve(result)
        }

        const ok = module.showWorktreeCreateDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(normalizeCreateResult(resultJson))
          },
          onFocusRequested,
        )
        if (!ok) settle({ decision: 'dismiss' })
      })
    },
    showWorktreeCreateDialogWithShowFailure: async (
      promptId,
      sourceWindowHandle,
      payload,
      onFocusRequested,
    ) => {
      if (!module) return { decision: 'show-failed' }

      return await new Promise<WorktreeCreateDialogShowResult>((resolve) => {
        let resolved = false
        const settle = (result: WorktreeCreateDialogShowResult) => {
          if (resolved) return
          resolved = true
          resolve(result)
        }

        const ok = module.showWorktreeCreateDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(normalizeCreateResult(resultJson))
          },
          onFocusRequested,
        )
        if (!ok) settle({ decision: 'show-failed' })
      })
    },
    hideWorktreeCreateDialog: (promptId) =>
      Boolean(module?.hideWorktreeCreateDialog(promptId)),
    showExtensionInstallDialog: async (promptId, sourceWindowHandle, payload) => {
      const showExtensionInstallDialog = module?.showExtensionInstallDialog
      if (!showExtensionInstallDialog) return 'show-failed'

      return await new Promise<ExtensionInstallDialogDecision>((resolve) => {
        let resolved = false
        const settle = (decision: ExtensionInstallDialogDecision) => {
          if (resolved) return
          resolved = true
          resolve(decision)
        }

        const ok = showExtensionInstallDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (decision: string) => {
            settle(normalizeDecision(decision))
          },
        )
        if (!ok) settle('show-failed')
      })
    },
    hideExtensionInstallDialog: (promptId) =>
      Boolean(module?.hideExtensionInstallDialog?.(promptId)),
  }
}
