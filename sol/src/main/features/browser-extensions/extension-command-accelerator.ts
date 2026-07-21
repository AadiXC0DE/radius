// Chrome's `commands` manifest key uses token names that Electron's
// accelerator parser does not accept verbatim. When such a string is
// handed to `globalShortcut` (register / isRegistered / unregister),
// Electron throws a synchronous `TypeError: ... conversion failure`.
// If that throw happens on a hot path (e.g. the `browser-window-focus`
// listener that re-registers extension command shortcuts) it escapes as
// an uncaught exception and takes down the whole main process.
//
// The fork's `extensions.getAllCommands()` is documented to return an
// `accelerator` "suitable for `globalShortcut.register`", but in practice
// it can emit raw Chrome tokens like `Alt+Period`. We translate the known
// divergent tokens here so the shortcut actually works, and callers still
// guard the `globalShortcut` calls so any residual bad string degrades to
// a logged no-op instead of a crash.

// Chrome key/modifier token -> Electron accelerator token.
const CHROME_TO_ELECTRON_TOKEN: Record<string, string> = {
  // Punctuation keys Electron only accepts as literal glyphs.
  Period: '.',
  Comma: ',',
  // Media key naming difference.
  MediaPrevTrack: 'MediaPreviousTrack',
  // Modifier naming differences.
  MacCtrl: 'Control',
  Search: 'Super',
}

/**
 * Translate a Chrome `commands`-style accelerator into one Electron's
 * `globalShortcut` accepts. Splits on `+`, remaps the tokens that differ,
 * and passes everything else through unchanged (letters, digits, F-keys,
 * arrows, and already-valid modifiers all match between the two).
 *
 * Pure string transform: unknown tokens are preserved so a still-invalid
 * accelerator remains visible to (and safely handled by) the caller.
 */
export function toElectronAccelerator(accelerator: string): string {
  return accelerator
    .split('+')
    .map((token) => CHROME_TO_ELECTRON_TOKEN[token] ?? token)
    .join('+')
}
