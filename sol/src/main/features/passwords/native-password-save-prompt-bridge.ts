import { loadNativeModule } from '@main/lib/native/load-native-module'
import type {
  PasswordSavePromptDecision,
  PasswordSavePromptShowRequest,
} from '@shared/password-save-prompt/contracts'

type NativePasswordSavePromptModule = {
  showPasswordSavePrompt: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (decision: string) => void,
  ) => boolean
  hidePasswordSavePrompt: (promptId: string) => boolean
}

export interface NativePasswordSavePromptBridge {
  isAvailable: () => boolean
  showPasswordSavePrompt: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: PasswordSavePromptShowRequest,
  ) => Promise<PasswordSavePromptDecision>
  hidePasswordSavePrompt: (promptId: string) => boolean
}

function normalizeDecision(decision: string): PasswordSavePromptDecision {
  if (decision === 'save' || decision === 'decline' || decision === 'never') {
    return decision
  }
  return 'dismiss'
}

export function getNativePasswordSavePromptBridge(): NativePasswordSavePromptBridge {
  const module = loadNativeModule<NativePasswordSavePromptModule>(
    'macos-password-save-prompt',
    'password_save_prompt_bridge.node',
  )

  return {
    isAvailable: () => Boolean(module),
    showPasswordSavePrompt: async (promptId, sourceWindowHandle, payload) => {
      if (!module) return 'dismiss'

      return await new Promise<PasswordSavePromptDecision>((resolve) => {
        let resolved = false
        const settle = (decision: PasswordSavePromptDecision) => {
          if (resolved) return
          resolved = true
          resolve(decision)
        }

        const ok = module.showPasswordSavePrompt(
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
    hidePasswordSavePrompt: (promptId) =>
      Boolean(module?.hidePasswordSavePrompt(promptId)),
  }
}
