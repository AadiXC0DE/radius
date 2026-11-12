import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import {
  rendererProfilesStore,
  type RendererProfilesStore,
} from '@renderer/features/profiles/state/renderer-profiles-store'
import {
  nextThemePreferenceForToggle,
  rendererAppearanceStore,
  type RendererAppearanceStore,
} from '@renderer/shared/appearance/renderer-appearance-store'
import {
  rendererBrowserShortcutRegistry,
  type RendererBrowserShortcutRegistry,
} from './renderer-browser-shortcut-registry'

const SPACE_SHORTCUTS: BrowserShortcutId[] = [
  ...Array.from({ length: 9 }, (_, index) => `profiles.switch-${index + 1}` as BrowserShortcutId),
  'spaces.previous',
  'spaces.next',
]

export interface RendererApplicationShortcutServiceHost {
  runBrowserShortcut: (id: BrowserShortcutId) => Promise<unknown>
  reportFailure: (operation: string, error: unknown) => void
}

/**
 * Window-lifetime owner for application commands that previously depended on
 * App.tsx hooks. Handlers resolve current store snapshots at invocation time;
 * React only consumes those stores for compatibility presentation.
 */
export class RendererApplicationShortcutService {
  private readonly owner = {}
  private releases: Array<() => void> = []
  private releaseTheme: (() => void) | null = null
  private unsubscribeAppearance: (() => void) | null = null
  private unsubscribeProfiles: (() => void) | null = null

  constructor(
    private readonly registry: Pick<RendererBrowserShortcutRegistry, 'register'>,
    private readonly profiles: Pick<
      RendererProfilesStore,
      'getSnapshot' | 'subscribe'
    >,
    private readonly appearance: Pick<
      RendererAppearanceStore,
      'getSnapshot' | 'setThemePreference' | 'subscribe'
    >,
    private readonly host: RendererApplicationShortcutServiceHost,
  ) {}

  start(): void {
    if (this.unsubscribeProfiles || this.unsubscribeAppearance) return
    this.unsubscribeProfiles = this.profiles.subscribe(this.reconcileThemeShortcut)
    this.unsubscribeAppearance = this.appearance.subscribe(() => {})
    this.releases = SPACE_SHORTCUTS.map(id => (
      this.registry.register(id, this.owner, () => this.switchSpace(id))
    ))
    this.reconcileThemeShortcut()
  }

  dispose(): void {
    this.unsubscribeProfiles?.()
    this.unsubscribeProfiles = null
    this.unsubscribeAppearance?.()
    this.unsubscribeAppearance = null
    this.releaseTheme?.()
    this.releaseTheme = null
    for (const release of this.releases.splice(0)) release()
  }

  private readonly reconcileThemeShortcut = (): void => {
    const privateBrowsing = this.profiles.getSnapshot().currentProfile?.offTheRecord === true
    if (privateBrowsing) {
      this.releaseTheme?.()
      this.releaseTheme = null
      return
    }
    this.releaseTheme ??= this.registry.register(
      'theme.toggle',
      this.owner,
      this.toggleTheme,
    )
  }

  private readonly toggleTheme = (): void => {
    const { resolvedTheme } = this.appearance.getSnapshot()
    void this.appearance
      .setThemePreference(nextThemePreferenceForToggle(resolvedTheme))
      .catch((error) => this.host.reportFailure('theme.toggle', error))
  }

  private switchSpace(id: BrowserShortcutId): void {
    // Main owns the window, live Space order, private-window guard, and
    // retained-surface switch. A renderer Profile list is not a Space list.
    void this.host.runBrowserShortcut(id)
      .catch(error => this.host.reportFailure(id, error))
  }
}

export const rendererApplicationShortcutService =
  new RendererApplicationShortcutService(
    rendererBrowserShortcutRegistry,
    rendererProfilesStore,
    rendererAppearanceStore,
    {
      runBrowserShortcut: id => window.browserShell.runBrowserShortcut(id, { source: 'keyboard' }),
      reportFailure: (operation, error) => {
        console.error(`[browser-shortcuts] ${operation} failed`, error)
      },
    },
  )

export function ensureWindowRendererApplicationShortcutService(): void {
  rendererApplicationShortcutService.start()
}
