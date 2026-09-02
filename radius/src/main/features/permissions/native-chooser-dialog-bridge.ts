import { loadNativeModule } from '@main/lib/native/load-native-module'
import type {
  BrowserShellChooserDialogRequest,
  BrowserShellChooserDialogResponse,
} from '@shared/choosers/contracts'

type NativeChooserDialogModule = {
  showChooserDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  hideChooserDialog: (promptId: string) => boolean
}

export type NativeChooserDialogBridge = {
  isAvailable: () => boolean
  showChooserDialog: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: BrowserShellChooserDialogRequest,
  ) => Promise<BrowserShellChooserDialogResponse | 'show-failed'>
  hideChooserDialog: (promptId: string) => boolean
}

function traceNativeChooserBridge(
  message: string,
  data: Record<string, unknown> = {},
): void {
  console.info('[permission-site-trace][radius.main.native-chooser-bridge]', message, data)
}

function normalizeChooserResult(resultJson: string): BrowserShellChooserDialogResponse {
  try {
    const parsed = JSON.parse(resultJson) as {
      action?: unknown
      certIndex?: unknown
    }
    if (parsed.action === 'select-certificate' && typeof parsed.certIndex === 'number') {
      return { action: 'select-certificate', certIndex: parsed.certIndex }
    }
    return { action: 'cancel' }
  } catch {
    return { action: 'cancel' }
  }
}

export function getNativeChooserDialogBridge(): NativeChooserDialogBridge {
  const module = loadNativeModule<NativeChooserDialogModule>(
    'macos-chooser-dialog',
    'chooser_dialog_bridge.node',
  )

  return {
    isAvailable: () => Boolean(module),
    showChooserDialog: async (promptId, sourceWindowHandle, payload) => {
      if (!module) return 'show-failed'
      traceNativeChooserBridge('showChooserDialog called', {
        promptId,
        kind: payload.kind,
        origin: payload.origin,
        certificateCount: payload.certificates?.length ?? 0,
      })

      return await new Promise<BrowserShellChooserDialogResponse | 'show-failed'>((resolve) => {
        let settled = false
        const settle = (response: BrowserShellChooserDialogResponse | 'show-failed') => {
          if (settled) return
          settled = true
          traceNativeChooserBridge('showChooserDialog settled', {
            promptId,
            kind: payload.kind,
            action: typeof response === 'string' ? response : response.action,
          })
          resolve(response)
        }

        const ok = module.showChooserDialog(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(normalizeChooserResult(resultJson))
          },
        )
        if (!ok) settle('show-failed')
      })
    },
    hideChooserDialog: (promptId) => {
      const ok = Boolean(module?.hideChooserDialog(promptId))
      traceNativeChooserBridge('hideChooserDialog called', { promptId, ok })
      return ok
    },
  }
}
