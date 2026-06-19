import { loadNativeModule } from '@main/lib/native/load-native-module'

export type WorktreeDeleteDialogDecision = 'accept' | 'cancel' | 'dismiss'
export type ExtensionInstallDialogDecision =
  | WorktreeDeleteDialogDecision
  | 'show-failed'

export type WorktreeDeleteDialogPayload = {
  title: string
  detail: string
  primaryLabel: string
  primaryKind?: 'danger' | 'primary'
  cancelLabel?: string
  appearance?: 'light' | 'dark'
}

export type WorktreeCreateDialogPayload = WorktreeDeleteDialogPayload & {
  defaultValue: string
  validationMessage?: string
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

export type ExtensionInstallDialogPayload = WorktreeDeleteDialogPayload & {
  appIconDataUrl?: string
  extensionIconDataUrl?: string
  permissions?: string[]
}

type NativeWorktreeDeleteDialogModule = {
  showWorktreeDeleteDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
  ) => boolean
  hideWorktreeDeleteDialog: (promptId: string) => boolean
  showWorktreeCreateDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  hideWorktreeCreateDialog: (promptId: string) => boolean
  showExtensionInstallDialog?: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
  ) => boolean
  hideExtensionInstallDialog?: (promptId: string) => boolean
}

export type NativeWorktreeDeleteDialogBridge = {
  isAvailable: () => boolean
  isExtensionInstallAvailable: () => boolean
  showWorktreeDeleteDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeDeleteDialogPayload,
  ) => Promise<WorktreeDeleteDialogDecision>
  hideWorktreeDeleteDialog: (promptId: string) => boolean
  showWorktreeCreateDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: WorktreeCreateDialogPayload,
  ) => Promise<WorktreeCreateDialogResult>
  hideWorktreeCreateDialog: (promptId: string) => boolean
  showExtensionInstallDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: ExtensionInstallDialogPayload,
  ) => Promise<ExtensionInstallDialogDecision>
  hideExtensionInstallDialog: (promptId: string) => boolean
}

function normalizeDecision(decision: string): WorktreeDeleteDialogDecision {
  if (decision === 'accept' || decision === 'cancel') return decision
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
    isAvailable: () => Boolean(module),
    isExtensionInstallAvailable: () =>
      Boolean(module?.showExtensionInstallDialog),
    showWorktreeDeleteDialog: async (promptId, sourceWindowHandle, payload) => {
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
        )
        if (!ok) settle('dismiss')
      })
    },
    hideWorktreeDeleteDialog: (promptId) =>
      Boolean(module?.hideWorktreeDeleteDialog(promptId)),
    showWorktreeCreateDialog: async (promptId, sourceWindowHandle, payload) => {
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
        )
        if (!ok) settle({ decision: 'dismiss' })
      })
    },
    hideWorktreeCreateDialog: (promptId) =>
      Boolean(module?.hideWorktreeCreateDialog(promptId)),
    showExtensionInstallDialog: async (promptId, sourceWindowHandle, payload) => {
      if (!module?.showExtensionInstallDialog) return 'show-failed'

      return await new Promise<ExtensionInstallDialogDecision>((resolve) => {
        let resolved = false
        const settle = (decision: ExtensionInstallDialogDecision) => {
          if (resolved) return
          resolved = true
          resolve(decision)
        }

        const ok = module.showExtensionInstallDialog(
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
