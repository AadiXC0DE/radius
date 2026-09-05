export const PASSWORD_SAVE_PROMPT_SHOW_CHANNEL = 'browser-shell:password-save-prompt:show'
export const PASSWORD_SAVE_PROMPT_HIDE_CHANNEL = 'browser-shell:password-save-prompt:hide'
export const PASSWORD_SAVE_PROMPT_OWNER_DEPARTURE_EVENT = 'browser-shell:password-save-prompt:owner-departure'
export const PASSWORD_SAVE_PROMPT_IS_NATIVE_AVAILABLE_CHANNEL =
  'browser-shell:password-save-prompt:is-native-available'

export type PasswordSavePromptDecision = 'save' | 'decline' | 'never' | 'dismiss'

export interface PasswordSavePromptRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PasswordSavePromptShowRequest {
  promptId: string
  origin: string
  host: string
  username?: string
  isUpdate: boolean
  overlayRect: PasswordSavePromptRect
  appearance?: 'light' | 'dark'
}

export interface PasswordSavePromptHideRequest {
  promptId: string
}
