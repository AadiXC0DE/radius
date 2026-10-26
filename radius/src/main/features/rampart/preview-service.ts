import { app, dialog, type WebContents, type WebFrameMain } from 'electron'
import { createRampartPreview } from './preview-page'
import { RampartModelService } from './model-service'

export const RAMPART_PREVIEW_WORLD = 12345
const STATE = 'globalThis.__radiusRampartPreview'
type Preview = { contents: WebContents; frame: WebFrameMain; timer?: ReturnType<typeof setTimeout>; busy: boolean; onNavigate: () => void; onDestroyed: () => void }

export class RampartPreviewService {
  private previews = new Map<number, Preview>()
  constructor(private model = new RampartModelService()) {}

  private evaluate(preview: Preview, code: string) {
    if (preview.contents.isDestroyed() || preview.contents.mainFrame !== preview.frame) return Promise.reject(Error('Page changed'))
    return preview.contents.executeJavaScriptInIsolatedWorld(RAMPART_PREVIEW_WORLD, [{ code }])
  }

  async toggle(contents: WebContents): Promise<void> {
    const previous = this.previews.get(contents.id)
    if (previous) {
      this.forget(previous)
      await this.evaluate(previous, `${STATE}?.dispose(); delete ${STATE}`).catch(() => {})
      return
    }
    if (contents.isDestroyed() || !/^https?:\/\//i.test(contents.getURL())) {
      throw Error('Open a website tab to use the Rampart preview.')
    }
    const preview: Preview = { contents, frame: contents.mainFrame, busy: false,
      onNavigate: () => this.forget(preview), onDestroyed: () => this.forget(preview) }
    this.previews.set(contents.id, preview)
    contents.once('did-navigate', preview.onNavigate)
    contents.once('destroyed', preview.onDestroyed)
    contents.once('render-process-gone', preview.onDestroyed)
    try {
      await this.evaluate(preview, `${STATE}?.dispose(); ${STATE}=(${createRampartPreview.toString()})(); undefined`)
      if (this.previews.get(contents.id) === preview) await this.scan(preview)
    } catch {
      if (this.previews.get(contents.id) !== preview) return
      this.forget(preview)
      await this.evaluate(preview, `${STATE}?.dispose(); delete ${STATE}`).catch(() => {})
      throw Error('The Rampart preview could not start on this page.')
    }
  }

  private async scan(preview: Preview): Promise<void> {
    if (this.previews.get(preview.contents.id) !== preview || preview.busy) return
    preview.busy = true
    try {
      const snapshot = await this.evaluate(preview, `${STATE}?.read()`) as { revision: number; texts: string[] } | null
      if (snapshot && this.previews.get(preview.contents.id) === preview) {
        const results = await this.model.classify(snapshot.texts)
        if (this.previews.get(preview.contents.id) !== preview) return
        await this.evaluate(preview, `${STATE}?.apply(${snapshot.revision}, ${JSON.stringify(results)})`)
      }
    } catch {
      if (this.previews.get(preview.contents.id) === preview) {
        await this.evaluate(preview, `${STATE}?.fail()`).catch(() => {})
      }
    } finally {
      preview.busy = false
      if (this.previews.get(preview.contents.id) === preview) {
        // Scheduling cadence, not an interaction animation or capture guarantee.
        preview.timer = setTimeout(() => { void this.scan(preview) }, 250)
      }
    }
  }

  private forget(preview: Preview): void {
    if (this.previews.get(preview.contents.id) !== preview) return
    this.previews.delete(preview.contents.id); clearTimeout(preview.timer)
    preview.contents.removeListener('did-navigate', preview.onNavigate)
    preview.contents.removeListener('destroyed', preview.onDestroyed)
    preview.contents.removeListener('render-process-gone', preview.onDestroyed)
    if (!this.previews.size) this.model.stop()
  }

  stop(): void {
    for (const preview of this.previews.values()) this.forget(preview)
    this.model.stop()
  }
}

const previewService = new RampartPreviewService()
app.once('will-quit', () => previewService.stop())
export async function toggleRampartPreview(contents: WebContents): Promise<void> {
  try { await previewService.toggle(contents) }
  catch (error) {
    await dialog.showMessageBox({ type: 'info', title: 'Rampart redaction preview',
      message: error instanceof Error ? error.message : 'Preview unavailable.' })
  }
}
