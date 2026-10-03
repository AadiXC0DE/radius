import { app, webContents, type WebContents } from 'electron'

let lifecycleInstalled = false
const trackedWebContents = new Map<number, WebContents>()

function installWebContentsLifecycleTracker(): void {
  if (lifecycleInstalled) return
  lifecycleInstalled = true
  app.on('web-contents-created', (_event, wc) => {
    const id = wc.id
    trackedWebContents.set(id, wc)
    wc.once('destroyed', () => {
      // Do not retain a tombstone: it keeps the entire closed page reachable.
      if (trackedWebContents.get(id) === wc) trackedWebContents.delete(id)
    })
  })
}

export function getAllTrackedWebContents(): WebContents[] {
  installWebContentsLifecycleTracker()
  const seen = new Set<number>()
  const candidates: WebContents[] = []

  for (const wc of webContents.getAllWebContents()) {
    seen.add(wc.id)
    candidates.push(wc)
  }

  for (const wc of trackedWebContents.values()) {
    if (seen.has(wc.id)) continue
    seen.add(wc.id)
    candidates.push(wc)
  }

  return candidates
}

export function findLiveWebContentsById(id: number): WebContents | null {
  const found = getAllTrackedWebContents().find((wc) => wc.id === id && !wc.isDestroyed())
  return found ?? null
}
