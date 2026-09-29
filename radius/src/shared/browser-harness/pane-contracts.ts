/**
 * Shell → main: the on-screen size of a tab's ContentView pane changed without
 * the window resizing (docked chat opened/closed, split divider dragged).
 *
 * Under a scaled device-metrics override the page cannot observe this itself:
 * every viewport metric it can read is the emulated one, and Chromium emits
 * Page.frameResized only when the emulated frame changes (probed Sep 29 2026).
 * The shell lays the pane out, so it reports the real size.
 */
export const BROWSER_HARNESS_PANE_RESIZED_CHANNEL = 'browser-shell:browser-harness-pane:resized'

export type BrowserHarnessPaneResizedEvent = {
  webContentsId: number
  /** CSS pixels of the shell = device-independent pixels of the pane. */
  width: number
  height: number
}
