import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

export type PasswordSaveDecision = 'save' | 'decline' | 'never'

export interface BrowserPasswordSavePromptRequest {
  id: string
  webContents: WebContentsHandle
  origin: string
  username: string
  isUpdate: boolean
  existingId?: string
  resolve: (decision: PasswordSaveDecision) => void
}

export const BROWSER_PASSWORD_SAVE_REQUEST_EVENT = 'browser-shell:password-save-request'
