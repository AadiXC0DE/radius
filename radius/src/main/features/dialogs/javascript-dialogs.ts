import {
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  type BrowserTab,
} from 'electron'

import {
  getNativeWorktreeDeleteDialogBridge,
  type WorktreeCreateDialogPayload,
  type WorktreeDeleteDialogPayload,
} from '@main/features/worktrees/native-worktree-delete-dialog-bridge'
import {
  JAVASCRIPT_DIALOG_SHOW_CHANNEL,
  JAVASCRIPT_DIALOG_UPDATE_BOUNDS_CHANNEL,
  type BrowserShellJavaScriptDialogBoundsUpdate,
  type BrowserShellJavaScriptDialogRequest,
  type BrowserShellJavaScriptDialogResponse,
} from '@shared/dialogs/contracts'

const activeJavaScriptDialogOwners = new Map<string, number>()

function displayOrigin(origin: string): string | null {
  try {
    const parsed = new URL(origin)
    if (parsed.protocol === 'data:') return null
    if (parsed.protocol === 'about:') return null
    if (parsed.protocol === 'file:') return 'local file'
    return parsed.host || origin
  } catch {
    return origin || 'this page'
  }
}

function dialogTitle(request: BrowserShellJavaScriptDialogRequest): string {
  switch (request.kind) {
    case 'alert':
      return 'Alert'
    case 'confirm':
      return 'Confirm'
    case 'prompt':
      return 'Prompt'
    case 'beforeunload':
      return request.isReload ? 'Reload site?' : 'Leave site?'
  }
}

function dialogMessage(request: BrowserShellJavaScriptDialogRequest): string {
  if (request.message) return request.message
  if (request.kind === 'beforeunload') return 'Changes you made may not be saved.'
  return ''
}

function dialogDetail(request: BrowserShellJavaScriptDialogRequest): string {
  const origin = displayOrigin(request.origin)
  const message = dialogMessage(request)
  if (origin && message) return `${origin}\n\n${message}`
  return message || origin || ''
}

function primaryLabel(request: BrowserShellJavaScriptDialogRequest): string {
  if (request.kind === 'beforeunload') return request.isReload ? 'Reload' : 'Leave'
  return 'OK'
}

function cancelLabel(request: BrowserShellJavaScriptDialogRequest): string {
  return request.kind === 'beforeunload' ? 'Stay' : 'Cancel'
}

function fallbackResponseForDialogFailure(
  request: BrowserShellJavaScriptDialogRequest,
): BrowserShellJavaScriptDialogResponse {
  return {
    action: request.kind === 'alert' || request.kind === 'beforeunload'
      ? 'accept'
      : 'cancel',
  }
}

function canUseMessageBoxFallback(
  request: BrowserShellJavaScriptDialogRequest,
): boolean {
  return request.kind === 'alert' || request.kind === 'confirm'
}

function nativeJavaScriptDialogPayload(
  request: BrowserShellJavaScriptDialogRequest,
): WorktreeDeleteDialogPayload {
  return {
    title: dialogTitle(request),
    detail: dialogDetail(request),
    primaryLabel: primaryLabel(request),
    primaryKind: 'primary',
    ...(request.kind === 'alert' ? {} : { cancelLabel: cancelLabel(request) }),
    appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    acceptsReturnKey: true,
    trapsFocus: true,
    dismissesOnOutsideClick: false,
    dialogStyle: 'settings-modal',
    presentationScope: request.presentationScope,
    pageViewportBounds: request.pageViewportBounds,
  }
}

function nativeJavaScriptPromptPayload(
  request: BrowserShellJavaScriptDialogRequest,
): WorktreeCreateDialogPayload {
  return {
    ...nativeJavaScriptDialogPayload(request),
    cancelLabel: cancelLabel(request),
    defaultValue: request.defaultValue ?? '',
    placeholder: 'Value',
    allowEmptyValue: true,
  }
}

type DialogOwnerWindow = BrowserWindow & {
  getBrowserTabs?: () => BrowserTab[]
}

function browserTabOwnsDialog(tab: BrowserTab, ownerTabId: number): boolean {
  return tab.id === ownerTabId || tab.webContents?.id === ownerTabId
}

function trackNativeDialogTabVisibility(
  parent: BrowserWindow,
  promptId: string,
  request: BrowserShellJavaScriptDialogRequest,
): () => void {
  const ownerTabId = request.browserSurface?.ownerTabId
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (typeof ownerTabId !== 'number' || !Number.isInteger(ownerTabId)) {
    return () => {}
  }

  const ownerWindow = parent as DialogOwnerWindow
  const updateVisibility = () => {
    if (parent.isDestroyed()) return
    const tabs = ownerWindow.getBrowserTabs?.() ?? []
    const activeTab = tabs.find((tab) => tab.focused)
      ?? tabs.find((tab) => tab.active)
      ?? tabs.find((tab) => tab.selected)
      ?? tabs.find((tab) => tab.highlighted)
    if (!activeTab) return
    bridge.setWorktreeDialogVisible(
      promptId,
      browserTabOwnsDialog(activeTab, ownerTabId),
    )
  }
  parent.on('browser-tab-activated', updateVisibility)
  parent.on('browser-tabs-changed', updateVisibility)
  updateVisibility()
  return () => {
    parent.off('browser-tab-activated', updateVisibility)
    parent.off('browser-tabs-changed', updateVisibility)
  }
}

async function showNativeJavaScriptDialog(
  parent: BrowserWindow,
  request: BrowserShellJavaScriptDialogRequest,
): Promise<BrowserShellJavaScriptDialogResponse | null> {
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (!bridge.isAvailable()) return null

  const promptId = request.dialogId?.trim() ||
    `javascript-dialog-${request.kind}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  activeJavaScriptDialogOwners.set(promptId, parent.webContents.id)
  try {
    if (request.kind === 'prompt') {
      const resultPromise = bridge.showWorktreeCreateDialogWithShowFailure(
        promptId,
        parent.getNativeWindowHandle(),
        nativeJavaScriptPromptPayload(request),
      )
      const stopTrackingVisibility = trackNativeDialogTabVisibility(
        parent,
        promptId,
        request,
      )
      try {
        const result = await resultPromise
        if (result.decision === 'show-failed') return null
        if (result.decision !== 'accept') return { action: 'cancel' }
        return { action: 'accept', value: result.value }
      } finally {
        stopTrackingVisibility()
      }
    }

    const decisionPromise = bridge.showWorktreeDeleteDialogWithShowFailure(
      promptId,
      parent.getNativeWindowHandle(),
      nativeJavaScriptDialogPayload(request),
    )
    const stopTrackingVisibility = trackNativeDialogTabVisibility(
      parent,
      promptId,
      request,
    )
    try {
      const decision = await decisionPromise
      if (decision === 'show-failed') return null
      if (request.kind === 'alert') return { action: 'accept' }
      return decision === 'accept' ? { action: 'accept' } : { action: 'cancel' }
    } finally {
      stopTrackingVisibility()
    }
  } catch (error) {
    console.warn('[browser-shell:dialogs] native JavaScript dialog failed', error)
    return null
  } finally {
    activeJavaScriptDialogOwners.delete(promptId)
  }
}

async function showMessageBoxJavaScriptDialog(
  parent: BrowserWindow,
  request: BrowserShellJavaScriptDialogRequest,
): Promise<BrowserShellJavaScriptDialogResponse> {
  try {
    const hasCancel = request.kind !== 'alert'
    const { response } = await dialog.showMessageBox(parent, {
      type: request.kind === 'beforeunload' ? 'warning' : 'none',
      title: dialogTitle(request),
      message: dialogTitle(request),
      detail: dialogDetail(request),
      buttons: hasCancel
        ? [primaryLabel(request), cancelLabel(request)]
        : [primaryLabel(request)],
      defaultId: 0,
      cancelId: hasCancel ? 1 : 0,
      noLink: true,
    })
    return response === 0 || request.kind === 'alert'
      ? { action: 'accept' }
      : { action: 'cancel' }
  } catch (error) {
    console.warn('[browser-shell:dialogs] JavaScript dialog failed', error)
    return fallbackResponseForDialogFailure(request)
  }
}

async function showJavaScriptDialog(
  parent: BrowserWindow,
  request: BrowserShellJavaScriptDialogRequest,
): Promise<BrowserShellJavaScriptDialogResponse> {
  const nativeResponse = await showNativeJavaScriptDialog(parent, request)
  if (nativeResponse) return nativeResponse

  if (canUseMessageBoxFallback(request)) {
    return showMessageBoxJavaScriptDialog(parent, request)
  }

  return fallbackResponseForDialogFailure(request)
}

export function registerJavaScriptDialogHandlers(): void {
  ipcMain.on(
    JAVASCRIPT_DIALOG_UPDATE_BOUNDS_CHANNEL,
    (
      event,
      request: BrowserShellJavaScriptDialogBoundsUpdate,
    ) => {
      const dialogId = request?.dialogId?.trim()
      if (!dialogId || activeJavaScriptDialogOwners.get(dialogId) !== event.sender.id) {
        return
      }
      getNativeWorktreeDeleteDialogBridge().setWorktreeDialogBounds(
        dialogId,
        request.pageViewportBounds,
      )
    },
  )
  ipcMain.handle(
    JAVASCRIPT_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: BrowserShellJavaScriptDialogRequest,
    ): Promise<BrowserShellJavaScriptDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: request.kind === 'beforeunload' ? 'accept' : 'cancel' }
      }
      return showJavaScriptDialog(sourceWindow, request)
    },
  )
}
