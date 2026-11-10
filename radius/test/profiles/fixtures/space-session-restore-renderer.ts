import { ipcRenderer } from 'electron'
import { RendererTabSessionPersistenceService } from '../../../src/renderer/features/tabs/runtime/renderer-tab-session-persistence-service'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../../src/renderer/features/native-shell/native-browser-shell-tabs-source'
import { TAB_SESSION_FLUSH_COMPLETE_CHANNEL, TAB_SESSION_FLUSH_REQUEST_EVENT, TAB_SESSION_SAVE_CHANNEL } from '../../../src/shared/tabs/tab-session'

// Supply the presentation source while the production service reads the live
// native model, serializes it, saves over IPC, and acknowledges the main flush.
const listeners = new Set<() => void>()
const stats = { saves: 0, timerRuns: 0, flushes: 0, lastDelay: 0, lastFlushOk: false }
const current = () => window.webContents.getCurrentWindowSnapshot()
// Match the shell bootstrap, which creates a new-tab placeholder in an empty Space.
if (!current().ids.length) window.webContents.createTab({ url: 'about:blank', active: true })
const source = {
  getSnapshot: () => {
    const snapshot = current()
    return {
      ready: true, workspaceRevision: snapshot.revision, nativeRevision: snapshot.revision,
      nativeLayoutRevision: snapshot.layoutRevision, activeTabId: snapshot.activeTabId,
      tabs: snapshot.states.map(state => ({ ...state, tabId: state.id })), tabGroups: [],
      getWebContentsById: (id: number) => snapshot.handles.find(handle => handle.id === id) ?? null,
    } as unknown as NativeBrowserShellTabsSourceSnapshot
  },
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
}
window.webContents.onCurrentWindowSnapshotChanged(() => { for (const listener of listeners) listener() })
const service = new RendererTabSessionPersistenceService({
  agentOwnership: { getVersion: () => 0, ownedTabIds: () => new Set(), subscribe: () => () => {} },
  getCurrentWindowSnapshot: current,
  subscribeNativeSnapshot: listener => window.webContents.onCurrentWindowSnapshotChanged(listener),
  scheduleTimer: (callback, delay) => {
    stats.lastDelay = delay
    return globalThis.setTimeout(() => { stats.timerRuns++; callback() }, delay)
  },
  clearTimer: timer => globalThis.clearTimeout(timer),
  saveSnapshot: async snapshot => {
    const ok = await ipcRenderer.invoke(TAB_SESSION_SAVE_CHANNEL, snapshot)
    stats.saves++
    return ok
  },
  subscribeFlush: listener => {
    const handler = (_event: unknown, requestId: string) => { stats.flushes++; listener(requestId) }
    ipcRenderer.on(TAB_SESSION_FLUSH_REQUEST_EVENT, handler)
    return () => { ipcRenderer.removeListener(TAB_SESSION_FLUSH_REQUEST_EVENT, handler) }
  },
  completeFlush: (requestId, ok) => {
    stats.lastFlushOk = ok
    ipcRenderer.send(TAB_SESSION_FLUSH_COMPLETE_CHANNEL, { requestId, ok })
  },
})
service.bind({}, source, { offTheRecord: false })
Object.assign(window, { sessionRestoreTest: {
  stats: () => ({ ...stats }),
  addPendingTab: (url: string, partition: string) => {
    window.webContents.createTab({ url, partition, active: true })
    for (const listener of listeners) listener()
    return { ...stats }
  },
} })
