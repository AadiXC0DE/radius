/**
 * Agent Module - Multi-adapter support for different AI agents
 *
 * This module provides a plugin architecture for supporting multiple
 * AI agents (Cursor, Claude Code, Codex, etc.) with a unified interface.
 */
export { DEFAULT_TOOL_LABELS } from './types';
export { basenameFromPath, fileFromShellReadCommand, meaningfulToolLabel, isShellSedCommand, searchQueryFromShellCommand, shellArgCommand, shellArgPath, shellCommandKind, stripShellWrapper, stripToolLabelPrefix, summarizeShellCommand, unquoteShellToken, } from './shell-command-summary';
export { SOL_AGENT_EVENT_PROTOCOL, SOL_AGENT_EVENT_VERSION, createSolAgentEventBase, projectSolAgentEventToAgentEvents, projectSolAgentEventsToAgentEvents, } from './sol-events';
export { agentEventToCanonicalSolEvents, createCanonicalSolAgentEvent, createPatchFromDisplayDiff, filePatchFromPayload, filePatchesFromToolCompletion, isCanonicalSolAgentEvent, projectCanonicalSolEventToAgentEvents, projectCanonicalSolEventsToAgentEvents, } from './canonical-sol-events';
export { SolAgentEventReducer, createSolAgentEventReducerState, } from './sol-event-reducer';
export { SolAgentEventObserverRegistry, solAgentEventObserverRegistry, } from './sol-event-observer';
export { SOL_PERMISSION_IMPLICATIONS, SOL_EXTENSION_API_VERSION, SOL_EXTENSION_PROTOCOL, assertSolExtensionPermission, assertSolExtensionManifest, defineSolExtensionManifest, getSolExtensionDeclaredPermissions, getSolExtensionEffectivePermissions, hasSolExtensionPermission, hasSolPiExtension, } from './sol-extension';
export { BaseAgentAdapter } from './adapter';
// Registry
export { AgentAdapterRegistry } from './registry';
export { buildMcpToolMetadata, parseMcpToolIdentity, resolveMcpToolIdentity, } from './mcp';
// Concrete renderer-side adapters (cursor, claude-code, codex, opencode) live
// in `@inspector/chat-agents`. Consumers register the ones they need at
// startup via `AgentAdapterRegistry.register(...)` or `registerAllAgents`.
