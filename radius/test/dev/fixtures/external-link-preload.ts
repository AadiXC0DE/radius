import { ipcRenderer } from 'electron'
import { createPendingOpenUrlQueue } from '../../../src/preload/lib/pending-open-url-queue.ts'
import { RendererPendingOpenUrlService } from '../../../src/renderer/features/tabs/runtime/renderer-pending-open-url-service.ts'
import { OPEN_URL_IN_TAB_EVENT } from '../../../src/shared/tabs/open-url-in-tab.ts'

const queue = createPendingOpenUrlQueue()
ipcRenderer.on(OPEN_URL_IN_TAB_EVENT, (_event, request) => queue.receive(request))
const service = new RendererPendingOpenUrlService({ available: () => true, subscribe: queue.subscribe })
let ready = false
let owner = {}
let changed = () => {}
const source = {
  getSnapshot: () => ({ ready, addTab: async (url: string, active: boolean) => {
    const tab = window.webContents.createTab({ url, active })
    await tab.whenReady()
    return tab.id
  } }),
  subscribe: (listener: () => void) => { changed = listener; return () => {} },
}
Object.assign(window, {
  startLinkReceiver: () => service.bind(owner, source as never),
  finishLinkReceiverStartup: () => {
    service.release(owner)
    owner = {}
    service.bind(owner, source as never)
    ready = true
    changed()
  },
})
