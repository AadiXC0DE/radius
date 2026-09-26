// Backwards-compatible re-export. The hook registers temporary React-owned
// handlers into the window-lifetime shortcut registry; transport lives outside
// React and starts before the host root mounts.
export { useBrowserShortcut } from '@renderer/lib/shortcuts/browser-shortcuts-provider'
