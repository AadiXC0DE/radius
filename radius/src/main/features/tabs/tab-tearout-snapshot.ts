import { rampartPreviewPolicy } from '../rampart/preview-policy-state'
// Deliberately resolve through the source window, never a process-global
// webContents lookup or the active tab. A background/split tab may be dragged.
type SnapshotImage = {
  resize?: (options: { width: number; quality: 'good' }) => SnapshotImage
  isEmpty(): boolean
  toPNG(): { toString(encoding: 'base64'): string }
}
type SnapshotContents = {
  id: number
  isDestroyed(): boolean
  capturePage(): Promise<SnapshotImage>
}
type SnapshotTab = { webContents?: SnapshotContents | null }
type SnapshotOwner = {
  isDestroyed(): boolean
  getBrowserTab?: (id: number) => SnapshotTab | null
  getBrowserTabs?: () => SnapshotTab[]
  getBrowserSurfaceTabs?: () => SnapshotTab[]
}

export async function captureTearOutContentSnapshot(
  owner: SnapshotOwner,
  identity: { tabId: number; webContentsId: number },
  thumbnailWidth?: number,
): Promise<string | undefined> {
  const policy = rampartPreviewPolicy()
  if (policy.enabled) return undefined
  if (!Number.isSafeInteger(identity.webContentsId) || identity.webContentsId <= 0) return undefined
  const resolve = (): SnapshotContents | undefined => {
    if (owner.isDestroyed()) return undefined
    // The second ID is a WebContents identity, not an alias for a BrowserTab ID.
    const direct = owner.getBrowserTab?.(identity.tabId)?.webContents
    if (direct?.id === identity.webContentsId && !direct.isDestroyed()) return direct
    return [...(owner.getBrowserTabs?.() ?? []), ...(owner.getBrowserSurfaceTabs?.() ?? [])]
      .map((tab) => tab.webContents)
      .find((contents): contents is SnapshotContents => Boolean(
        contents && contents.id === identity.webContentsId && !contents.isDestroyed(),
      ))
  }
  try {
    const contents = resolve()
    if (!contents) return undefined
    const image = await contents.capturePage()
    // A close/adoption may race capture. Do not deliver pixels for a tab no
    // longer owned by this source window, even if the capture itself succeeded.
    if (rampartPreviewPolicy().generation !== policy.generation || resolve() !== contents || image.isEmpty()) return undefined
    const preview = thumbnailWidth && image.resize
      ? image.resize({ width: Math.max(1, Math.min(528, Math.round(thumbnailWidth))), quality: 'good' })
      : image
    return `data:image/png;base64,${preview.toPNG().toString('base64')}`
  } catch {
    // Discarded, protected or closing pages can refuse capture. The native
    // mini-window retains its opaque placeholder instead of blocking the drag.
    return undefined
  }
}
