import { ipcRenderer } from 'electron'
import { createRampartPreview } from '../../../src/main/features/rampart/preview-page'

// Test-only document-start experiment. It deliberately delays each result in
// the main process so first paint cannot depend on inference being quick.
let preview: ReturnType<typeof createRampartPreview> | undefined
let stopped = false
let timer: ReturnType<typeof setTimeout> | undefined
const root = new MutationObserver(start)
function start() {
  if (preview || !document.documentElement) return
  root.disconnect()
  preview = createRampartPreview()
  void drain()
}
async function drain() {
  if (stopped || !preview) return
  const snapshot = await preview.next()
  if (snapshot) {
    try { preview.apply(snapshot.revision, await ipcRenderer.invoke('rampart-loading-probe', snapshot.texts)) }
    catch { preview.fail(snapshot.revision) }
  }
  if (!stopped) timer = setTimeout(() => { void drain() }, snapshot ? 0 : 20)
}
window.addEventListener('pagehide', () => { stopped = true; clearTimeout(timer); root.disconnect(); preview?.dispose() }, { once: true })
root.observe(document, { childList: true })
start()
