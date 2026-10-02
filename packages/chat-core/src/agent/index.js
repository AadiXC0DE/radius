/**
 * Agent Module - Multi-adapter support for different AI agents
 *
 * This module provides a plugin architecture for supporting multiple
 * AI agents (Cursor, Claude Code, Codex, etc.) with a unified interface.
 */
export { DEFAULT_TOOL_LABELS } from './types';
export { basenameFromPath, fileFromShellReadCommand, meaningfulToolLabel, isShellSedCommand, searchQueryFromShellCommand, shellArgCommand, shellArgPath, shellCommandKind, stripShellWrapper, stripToolLabelPrefix, summarizeShellCommand, unquoteShellToken, } from './shell-command-summary';
export { RADIUS_AGENT_EVENT_PROTOCOL, RADIUS_AGENT_EVENT_VERSION, createRadiusAgentEventBase, projectRadiusAgentEventToAgentEvents, projectRadiusAgentEventsToAgentEvents, } from './radius-events';
export { agentEventToCanonicalRadiusEvents, createCanonicalRadiusAgentEvent, createPatchFromDisplayDiff, filePatchFromPayload, filePatchesFromToolCompletion, isCanonicalRadiusAgentEvent, projectCanonicalRadiusEventToAgentEvents, projectCanonicalRadiusEventsToAgentEvents, visibleCanonicalRadiusEvents, } from './canonical-radius-events';
export { RadiusAgentEventReducer, createRadiusAgentEventReducerState, } from './radius-event-reducer';
export { RadiusAgentEventObserverRegistry, radiusAgentEventObserverRegistry, } from './radius-event-observer';
export { RADIUS_PERMISSION_IMPLICATIONS, RADIUS_EXTENSION_API_VERSION, RADIUS_EXTENSION_PROTOCOL, assertRadiusExtensionPermission, assertRadiusExtensionManifest, defineRadiusExtensionManifest, getRadiusExtensionDeclaredPermissions, getRadiusExtensionEffectivePermissions, hasRadiusExtensionPermission, hasRadiusPiExtension, } from './radius-extension';
export { buildChatTextRenderManifest, buildChatTurnRenderSource, buildChatTurnRenderManifest, } from './chat-turn-render-manifest';
export { BaseAgentAdapter } from './adapter';
// Registry
export { AgentAdapterRegistry } from './registry';
export { buildMcpToolMetadata, parseMcpToolIdentity, resolveMcpToolIdentity, } from './mcp';
// Concrete renderer-side adapters (cursor, claude-code, codex, opencode) live
// in `@inspector/chat-agents`. Consumers register the ones they need at
// startup via `AgentAdapterRegistry.register(...)` or `registerAllAgents`.
