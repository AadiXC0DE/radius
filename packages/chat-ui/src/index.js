/**
 * `@inspector/chat-ui` root barrel — starter kit.
 *
 * Only cross-cutting symbols that nearly every chat host needs live here.
 * Specialized areas (tool views, agent-item renderers, composer pieces,
 * markdown helpers, hooks, low-level components) are reachable via
 * subpaths declared in `package.json#exports`:
 *
 *   - `@inspector/chat-ui/tools`         — per-tool containers + presentations
 *   - `@inspector/chat-ui/agent-items`   — Shared* renderers + planning views
 *   - `@inspector/chat-ui/composer`      — ChatInput building blocks
 *   - `@inspector/chat-ui/markdown`      — MarkdownMessage internals + CodeBlock
 *   - `@inspector/chat-ui/components`    — leaf presentational widgets
 *   - `@inspector/chat-ui/shells`        — ChatPageShell / ChatScrollableTranscript / ...
 *   - `@inspector/chat-ui/contexts`      — *Context modules
 *   - `@inspector/chat-ui/hooks`         — use* hooks
 *   - `@inspector/chat-ui/helpers`       — diff / markdown / streaming text helpers
 *   - `@inspector/chat-ui/styles`        — CSS-in-JS style constants
 *   - `@inspector/chat-ui/UserMessage`   — UserMessage bubble + resubmit helpers
 *
 * Adding a new symbol here requires it to be a true cross-cutting "starter"
 * API. Otherwise add it to the relevant subpath barrel instead.
 */
// ----------------------------------------------------------------------------
// Starter components — what nearly every host renders directly
// ----------------------------------------------------------------------------
export { ChatBubble } from './components/ChatBubble';
export { ChatInput } from './composer/ChatInput';
export { MarkdownMessage, normalizeCodeFences, } from './markdown/MarkdownMessage';
// ----------------------------------------------------------------------------
// Shells — full-screen / scrollable chat surfaces
// ----------------------------------------------------------------------------
export { ChatPageShell } from './shells/ChatPageShell';
export { ChatScrollableTranscript, collectChatFileChanges, } from './shells/ChatScrollableTranscript';
export { buildChatTurnLayoutPlan, getCachedChatTurnLayoutPlan, getBrowserChatTextMeasurer, layoutChatMarkdownHeight, CHAT_TURN_LAYOUT_PLAN_VERSION, } from './shells/chatTurnDeterministicLayout';
export { ChatTranscript, } from './shells/ChatTranscript';
export { ChatEmptyState } from './shells/ChatEmptyState';
// ----------------------------------------------------------------------------
// Hooks — primary chat session driver
// ----------------------------------------------------------------------------
export { useChatSession, } from './hooks/useChatSession';
// ----------------------------------------------------------------------------
// User-message bubble (read view + inline edit + resubmit)
// ----------------------------------------------------------------------------
export { UserMessage, useUserMessageState, ConfirmResubmitDialog, getResubmitDefaultAction, getResubmitSkipPreference, setResubmitDefaultAction, setResubmitSkipPreference, getAutomaticResubmitAction, mapExistingAttachments, MAX_CONSOLE_LOG_SNAPSHOTS, EMPTY_ATTACHMENTS, } from './UserMessage';
// ----------------------------------------------------------------------------
// Editing-state contexts shared between message-list hosts and UserMessage
// ----------------------------------------------------------------------------
export { ChatMessageEditingContext, UserMessageEditingStateContext, AgentStreamingContext, UndoBaselineContext, } from './contexts';
