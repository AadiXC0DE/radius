import { app, webContents, type WebContents } from 'electron'

type TrackedWebContents = {
  wc: WebContents
  destroyed: boolean
}

let lifecycleInstalled = false
const trackedWebContents = new Map<number, TrackedWebContents>()

function installWebContentsLifecycleTracker(): void {
  if (lifecycleInstalled) return
  lifecycleInstalled = true
  app.on('web-contents-created', (_event, wc) => {
    trackedWebContents.set(wc.id, { wc, destroyed: false })
    wc.once('destroyed', () => {
      const tracked = trackedWebContents.get(wc.id)
      if (tracked) tracked.destroyed = true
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

  for (const entry of trackedWebContents.values()) {
    if (entry.destroyed || seen.has(entry.wc.id)) continue
    seen.add(entry.wc.id)
    candidates.push(entry.wc)
  }

  return candidates
}

export function findLiveWebContentsById(id: number): WebContents | null {
  const found = getAllTrackedWebContents().find((wc) => wc.id === id && !wc.isDestroyed())
  return found ?? null
}
