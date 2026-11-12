import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import type { BrowserShortcutDispatchOptions } from '@main/lib/browser-shortcuts'
import { ProfileSpaceSwitchCancelledError, type ProfileSpacesController, type ProfileSpaceWindow } from './profile-spaces-controller'

export function createProfileSpaceShortcutHandlers<W extends ProfileSpaceWindow>(deps: {
  resolveWindow(options: BrowserShortcutDispatchOptions): W | null
  isBrowserWindow(window: W): boolean
  spaceIds(window: W): readonly string[]
  spaces: ProfileSpacesController<W>
  onError(error: unknown): void
}) {
  const switchAdjacent = (direction: -1 | 1, options: BrowserShortcutDispatchOptions): void => {
    const window = deps.resolveWindow(options)
    if (!window || window.isDestroyed() || !deps.isBrowserWindow(window)) return
    const source = deps.spaces.activeWindowFor(window)
    if (source.isDestroyed() || !deps.isBrowserWindow(source)) return
    // Use the exact projection used by the dots, including private-profile
    // exclusion and persisted Space order.
    void deps.spaces.switchAdjacent(source, deps.spaceIds(source), direction)
      .catch(error => {
        if (!(error instanceof ProfileSpaceSwitchCancelledError)) deps.onError(error)
      })
  }
  const numbered = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [
    `profiles.switch-${index+1}`, (options: BrowserShortcutDispatchOptions) => {
      const window = deps.resolveWindow(options)
      if (!window || window.isDestroyed() || !deps.isBrowserWindow(window)) return
      const source = deps.spaces.activeWindowFor(window)
      const id = deps.spaceIds(source)[index]
      if (!id || source.isDestroyed() || !deps.isBrowserWindow(source)) return
      void deps.spaces.switchTo(source, id).catch(error => {
        if (!(error instanceof ProfileSpaceSwitchCancelledError)) deps.onError(error)
      })
    },
  ])) as Partial<Record<BrowserShortcutId, (options: BrowserShortcutDispatchOptions) => void>>
  return {
    ...numbered,
    'spaces.previous': (options: BrowserShortcutDispatchOptions) => switchAdjacent(-1, options),
    'spaces.next': (options: BrowserShortcutDispatchOptions) => switchAdjacent(1, options),
  }
}
