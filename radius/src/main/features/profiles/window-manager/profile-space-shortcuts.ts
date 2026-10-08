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
    // exclusion and stable creation order (not registry default/recency order).
    void deps.spaces.switchAdjacent(source, deps.spaceIds(source), direction)
      .catch(error => {
        if (!(error instanceof ProfileSpaceSwitchCancelledError)) deps.onError(error)
      })
  }
  return {
    'spaces.previous': (options: BrowserShortcutDispatchOptions) => switchAdjacent(-1, options),
    'spaces.next': (options: BrowserShortcutDispatchOptions) => switchAdjacent(1, options),
  }
}
