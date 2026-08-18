import type {
  BrowserShellPersistedWindowBounds,
  BrowserShellPersistedWindowState,
} from '@shared/tabs/tab-session'

export type InitialBrowserWindowState = {
  bounds?: BrowserShellPersistedWindowBounds
  maximize: boolean
  fullscreen: boolean
}

export function resolveInitialBrowserWindowState(
  requestedBounds: BrowserShellPersistedWindowBounds | undefined,
  savedState: BrowserShellPersistedWindowState | null | undefined,
): InitialBrowserWindowState {
  if (requestedBounds) {
    return {
      bounds: requestedBounds,
      maximize: false,
      fullscreen: false,
    }
  }
  if (!savedState) {
    return {
      maximize: false,
      fullscreen: false,
    }
  }
  const fullscreen = savedState.fullscreen === true
  return {
    bounds: savedState.bounds,
    maximize: !fullscreen && savedState.maximized === true,
    fullscreen,
  }
}
