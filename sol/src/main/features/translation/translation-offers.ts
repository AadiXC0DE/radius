import { BrowserWindow, dialog, ipcMain } from 'electron'

import {
  TRANSLATION_SHOW_OFFER_CHANNEL,
  type TranslationShowOfferRequest,
  type TranslationShowOfferResponse,
} from '@shared/translation/contracts'

// Compatibility fallback for older renderer paths. Browser-shell's normal
// translate offer UI is the in-window renderer bubble.
function displayOrigin(request: TranslationShowOfferRequest): string {
  try {
    return new URL(request.origin).host || request.origin
  } catch {
    return request.origin || 'this page'
  }
}

function displayLanguage(code: string): string {
  return code.trim() || 'the detected language'
}

export function registerTranslationHandlers(): void {
  ipcMain.handle(
    TRANSLATION_SHOW_OFFER_CHANNEL,
    async (
      event,
      request: TranslationShowOfferRequest,
    ): Promise<TranslationShowOfferResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const sourceLanguage = displayLanguage(request.pageLanguage)
      const targetLanguage = displayLanguage(request.suggestedTarget)
      const result = await dialog.showMessageBox(sourceWindow ?? undefined, {
        type: 'question',
        title: 'Translate page?',
        message: `Translate ${displayOrigin(request)}?`,
        detail: `Chromium detected ${sourceLanguage}. Translate this page to ${targetLanguage}?`,
        buttons: [
          'Not Now',
          `Never ${sourceLanguage}`,
          'Never Site',
          `Always ${sourceLanguage}`,
          'Translate',
        ],
        cancelId: 0,
        defaultId: 4,
        noLink: true,
      })

      if (result.response === 1) {
        return { action: 'never-translate-language' }
      }
      if (result.response === 2) {
        return { action: 'never-translate-site' }
      }
      if (result.response === 3) {
        return {
          action: 'always-translate-language',
          targetLanguage: request.suggestedTarget,
        }
      }
      if (result.response === 4) {
        return {
          action: 'translate',
          targetLanguage: request.suggestedTarget,
        }
      }
      return { action: 'dismiss' }
    },
  )
}
