import type { WebContents } from 'electron'
import { javaScriptDialogs } from '../../../dialogs/javascript-dialog-registry.ts'
import { assertBrowserOperationActive, noteBrowserInputDispatch } from '../../page-session/operation-scope.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

export function createDialogsFacade(wc: WebContents) {
  const respond = async (id: string, accept: boolean, text?: string) => {
    assertBrowserOperationActive()
    if (wc.isDestroyed()) throw new Error('The dialog target has been destroyed.')
    if (typeof id !== 'string' || !id) throw new Error('Use a dialog id from tab.dialogs.list().')
    await ensureBrowserRunCommandAllowed({ kind: 'currentTab', action: accept ? 'tab.dialogs.accept' : 'tab.dialogs.dismiss', currentUrl: wc.getURL() })
    assertBrowserOperationActive()
    const dialog = javaScriptDialogs.list(wc.id).find((item) => item.id === id)
    if (!dialog) throw new Error('This dialog is no longer pending on this tab. Read tab.dialogs.list() again.')
    if (text !== undefined && (typeof text !== 'string' || dialog.kind !== 'prompt')) {
      throw new Error('Dialog text is only supported for a JavaScript prompt.')
    }
    noteBrowserInputDispatch(accept ? 'tab.dialogs.accept' : 'tab.dialogs.dismiss')
    const answered = await javaScriptDialogs.respond(wc.id, id, accept
      ? { action: 'accept', ...(dialog.kind === 'prompt' ? { value: text ?? dialog.defaultValue ?? '' } : {}) }
      : { action: 'cancel' })
    return { ok: answered, id, targetId: `wc:${wc.id}`, action: accept ? 'accept' : 'dismiss' }
  }
  return {
    list: () => { assertBrowserOperationActive(); return javaScriptDialogs.list(wc.id) },
    accept: (id: string, options: { text?: string } = {}) => respond(id, true, options.text),
    dismiss: (id: string) => respond(id, false),
  }
}
