import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import type { PageZoomCommand } from '@shared/page-zoom'
import {
  rendererBrowserShortcutRegistry,
  type RendererBrowserShortcutRegistry,
} from '@renderer/lib/shortcuts/renderer-browser-shortcut-registry'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  rendererPageZoomCommandService,
  type RendererPageZoomCommandService,
} from './renderer-page-zoom-command-service'

const PAGE_ZOOM_SHORTCUTS = [
  ['page.zoom-reset', 'reset'],
  ['page.zoom-in', 'in'],
  ['page.zoom-out', 'out'],
] as const satisfies ReadonlyArray<readonly [BrowserShortcutId, PageZoomCommand]>

export class RendererNativePageZoomShortcutService {
  private readonly owner = {}
  private source: Pick<NativeBrowserShellTabsSource, 'getSnapshot'> | null = null
  private releases: Array<() => void> = []

  constructor(
    private readonly registry: Pick<RendererBrowserShortcutRegistry, 'register'>,
    private readonly commands: Pick<RendererPageZoomCommandService, 'execute'>,
  ) {}

  update(source: Pick<NativeBrowserShellTabsSource, 'getSnapshot'>): void {
    this.source = source
    if (this.releases.length > 0) return
    this.releases = PAGE_ZOOM_SHORTCUTS.map(([id, command]) => (
      this.registry.register(id, this.owner, () => this.execute(command))
    ))
  }

  stop(): void {
    this.source = null
    for (const release of this.releases.splice(0)) release()
  }

  private execute(command: PageZoomCommand): void {
    const snapshot = this.source?.getSnapshot()
    const target = snapshot?.getWebContentsById(snapshot.activeTabId) ?? null
    this.commands.execute(target, command)
  }
}

export const rendererNativePageZoomShortcutService =
  new RendererNativePageZoomShortcutService(
    rendererBrowserShortcutRegistry,
    rendererPageZoomCommandService,
  )
