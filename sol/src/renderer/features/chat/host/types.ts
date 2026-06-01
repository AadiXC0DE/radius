/**
 * Cross-hook types for the browser-shell chat host.
 *
 * Lives at the host root (rather than inside `hooks/`) so callers
 * outside of the host (e.g. the chat surface) don't have to reach
 * into a specific hook module just to import a type.
 */

/**
 * Narrow handle exposed by the TipTap editor that the chat surface and
 * the send hook actually consume. Avoids importing the full `Editor`
 * type so that browser-shell doesn't tangle with the duplicate
 * `@tiptap/core` declarations resolved from `@inspector/chat-ui` vs
 * `browser-shell/node_modules`.
 */
export interface BrowserShellChatEditorHandle {
  getJSON: () => unknown
}
