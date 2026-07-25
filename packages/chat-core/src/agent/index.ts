/**
 * Agent Module - Multi-adapter support for different AI agents
 * 
 * This module provides a plugin architecture for supporting multiple
 * AI agents (Cursor, Claude Code, Codex, etc.) with a unified interface.
 */

// Normalized event types (input to processor)
export type {
  AgentEvent,
  AgentEventType,
  AgentEventBase,
  AgentPermissionDecisionId,
  AgentPermissionDecisionOption,
  AgentPermissionRequest,
  AgentPlanAction,
  AgentPlanActionIntent,
  AgentPlanInteraction,
  AgentPlanProposal,
  AgentPlanProposalState,
  AgentQuestion,
  AgentQuestionOption,
  AgentThinkingEvent,
  AgentAssistantEvent,
  AgentMemoryCitation,
  AgentMemoryCitationEntry,
  AgentToolCallEvent,
  AgentContextEvent,
  AgentResultEvent,
  AgentSystemEvent,
  AgentErrorEvent,
  AgentLogEvent,
  AgentUnknownEvent,
  ToolKind,
  AgentAdapterId,
  AgentAdapterMeta,
} from './types'

export { DEFAULT_TOOL_LABELS } from './types'

export {
  basenameFromPath,
  fileFromShellReadCommand,
  meaningfulToolLabel,
  isShellSedCommand,
  searchQueryFromShellCommand,
  shellArgCommand,
  shellArgPath,
  shellCommandKind,
  stripShellWrapper,
  stripToolLabelPrefix,
  summarizeShellCommand,
  unquoteShellToken,
  type ShellCommandKind,
} from './shell-command-summary'

export {
  SOL_AGENT_EVENT_PROTOCOL,
  SOL_AGENT_EVENT_VERSION,
  createSolAgentEventBase,
  projectSolAgentEventToAgentEvents,
  projectSolAgentEventsToAgentEvents,
} from './sol-events'

export {
  agentEventToCanonicalSolEvents,
  createCanonicalSolAgentEvent,
  createPatchFromDisplayDiff,
  filePatchFromPayload,
  filePatchesFromToolCompletion,
  isCanonicalSolAgentEvent,
  projectCanonicalSolEventToAgentEvents,
  projectCanonicalSolEventsToAgentEvents,
} from './canonical-sol-events'

export {
  SolAgentEventReducer,
  createSolAgentEventReducerState,
} from './sol-event-reducer'

export {
  SolAgentEventObserverRegistry,
  solAgentEventObserverRegistry,
} from './sol-event-observer'

export type {
  AgentEventToSolContext,
  CanonicalSolAgentEvent,
  CanonicalSolEventInput,
  CanonicalSolEventStatus,
  FilePatchToolCompletionInput,
  NormalizedFilePatch,
  SolAgentEventKind,
} from './canonical-sol-events'

export type {
  SolAgentEventReducerState,
  SolReducedPlanProgress,
  SolReducedPlanStep,
  SolReducedPlanStepStatus,
} from './sol-event-reducer'

export type {
  SolAgentEventObserver,
  SolAgentEventObserverContext,
} from './sol-event-observer'

export type {
  SolAgentEvent,
  SolAgentEventBase,
  SolAgentEventProtocol,
  SolAgentEventType,
  SolAgentEventVersion,
  SolContextUpdatedEvent,
  SolEventSource,
  SolFileChange,
  SolFilePatchUpdatedEvent,
  SolItemStatus,
  SolMcpProgressEvent,
  SolMessageCompletedEvent,
  SolMessageDeltaEvent,
  SolMessageStartedEvent,
  SolReasoningCompletedEvent,
  SolReasoningDeltaEvent,
  SolReasoningStartedEvent,
  SolReasoningSummaryStartedEvent,
  SolSystemNoticeEvent,
  SolToolCompletedEvent,
  SolToolDescriptor,
  SolToolOutputDeltaEvent,
  SolToolStartedEvent,
  SolTurnCompletedEvent,
  SolTurnErrorEvent,
  SolTurnStartedEvent,
} from './sol-events'

export {
  SOL_PERMISSION_IMPLICATIONS,
  SOL_EXTENSION_API_VERSION,
  SOL_EXTENSION_PROTOCOL,
  assertSolExtensionPermission,
  assertSolExtensionManifest,
  defineSolExtensionManifest,
  getSolExtensionDeclaredPermissions,
  getSolExtensionEffectivePermissions,
  hasSolExtensionPermission,
  hasSolPiExtension,
} from './sol-extension'

export type {
  SolAgentApi,
  SolAgentContextItem,
  SolAgentContextProvider,
  SolAgentExtensionContribution,
  SolAgentToolCall,
  SolAgentToolDefinition,
  SolBrowserApi,
  SolBrowserPageApi,
  SolBrowserScreenshot,
  SolBrowserTab,
  SolBrowserTabCreateInput,
  SolBrowserTabQuery,
  SolBrowserTabsApi,
  SolBrowserTabUpdateInput,
  SolDisposable,
  SolExtensionActivateContext,
  SolExtensionApiVersion,
  SolExtensionEntrypoint,
  SolExtensionHostApi,
  SolExtensionLogger,
  SolExtensionManifest,
  SolExtensionManifestInput,
  SolExtensionModule,
  SolExtensionPermission,
  SolExtensionProtocol,
  SolExtensionSecretsApi,
  SolExtensionStorageArea,
  SolExtensionTrustLevel,
  SolMaybePromise,
  SolNetworkApi,
  SolNetworkRequestInput,
  SolNetworkResponse,
  SolPiExtensionContribution,
  SolRendererSlot,
  SolShellApi,
  SolShellRunInput,
  SolShellRunResult,
  SolUiApi,
  SolUiCommandContribution,
  SolUiCommandHandler,
  SolUiCommandRuntimeContribution,
  SolUiCommandsApi,
  SolUiExtensionContribution,
  SolUiPanelContribution,
  SolUiPanelsApi,
  SolUiRendererApi,
  SolUiRendererContributionManifest,
} from './sol-extension'

// Output types (produced by processor for UI)
export type {
  ThinkingItem,
  ThinkingChildItem,
  AssistantItem,
  ToolItem,
  ExploreItem,
  InterleavedExploreItem,
  InterleavedItem,
  ThinkingSegment,
  SystemItem,
  ErrorItem,
  LogItem,
  AgentEventItem,
  AgentRunEntry,
  ProcessedAgentData,
  ProcessingOptions,
} from './output-types'

// Adapter interface
export type {
  AgentAdapter,
  AgentAdapterFactory,
  AdapterRegistryOptions,
} from './adapter'

export { BaseAgentAdapter } from './adapter'

// Registry
export { AgentAdapterRegistry } from './registry'

export {
  buildMcpToolMetadata,
  parseMcpToolIdentity,
  resolveMcpToolIdentity,
  type ParseMcpToolIdentityOptions,
} from './mcp'

// Concrete renderer-side adapters (cursor, claude-code, codex, opencode) live
// in `@inspector/chat-agents`. Consumers register the ones they need at
// startup via `AgentAdapterRegistry.register(...)` or `registerAllAgents`.
