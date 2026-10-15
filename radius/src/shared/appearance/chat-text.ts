/** Sent-message foreground in internal chat pages
 * (--chat-user-bubble-text / --theme-fg-primary in browser-shell.css).
 * Private internal pages have their own foreground override.
 */
export function chatTextColor(dark: boolean, privateWindow = false): string {
  return privateWindow ? '#F7F4FF' : dark ? '#F5F5F5' : '#171717'
}
