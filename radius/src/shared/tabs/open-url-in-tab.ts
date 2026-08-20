// IPC contract for routing a single navigation request from the main
// process into a specific browser-shell window's renderer, which then
// opens it as a new tab. Used by the native settings panel's profile
// pane (Privacy, Passwords, Credit Cards, Notifications) to open
// radius:// Chrome-WebUI aliases in the correct profile window.

export const OPEN_URL_IN_TAB_EVENT = 'browser-shell:tabs:open-url'

export type OpenUrlInTabRequest = {
  active?: boolean
  url: string
}
