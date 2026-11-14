import { readChatCreationSeed, stripChatCreationSeed } from '@shared/chat/chat-creation-seed'

// Evaluated once, before boot and React. No cross-tab cache or history restore:
// this is a birth snapshot, never authority for a later navigation or reload.
export const chatCreationSeed = typeof window === 'undefined' ? null : readChatCreationSeed(window.location.href)
if (chatCreationSeed) {
  try { window.history.replaceState(window.history.state, '', stripChatCreationSeed(window.location.href)) } catch { /* Restricted history does not block boot. */ }
}
