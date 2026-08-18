// Backwards-compatible re-export. The hook is now backed by the
// `<BrowserShortcutsProvider>` (one IPC listener for the whole app +
// O(1) map lookup). Existing call sites that import from this path
// keep working unchanged.
export { useBrowserShortcut } from '@renderer/lib/shortcuts/browser-shortcuts-provider'
