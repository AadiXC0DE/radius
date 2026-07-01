import type { AgentEvent, CanonicalSolEventInput } from '@inspector/chat-core'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatStartRequest,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import type {
  SolAgentHostBrowserHarnessControlLease,
  SolAgentHostImage,
} from '@shared/agent-runtime/agent-host-contracts'
import type {
  AgentHarnessModelCatalogListInput,
  AgentHarnessRuntimeProviderModelCatalog,
} from '@shared/agent-runtime/harness-model-catalog'

export type RuntimeManagedAgentExtensionId = 'pi' | 'codex' | 'claude-code' | (string & {})
export type RuntimeManagedAgentRawAdapter = 'pi' | 'codex' | 'claude-code' | (string & {})
export type RuntimeAgentCanonicalEventInput = Omit<
  CanonicalSolEventInput,
  'conversationId' | 'turnId' | 'seq' | 'source' | 'runId'
> & {
  runId?: string
  source?: CanonicalSolEventInput['source']
}

export interface RuntimeAgentTurnSink {
  emitEvent(event: AgentEvent, modelId: string): void
  emitCanonicalEvents?(events: RuntimeAgentCanonicalEventInput[], modelId: string): void
  end(payload: BrowserShellChatEndPayload): void
  authFallback(message: string): void
}

export interface RuntimeAgentTurnStartInput {
  requestId: string
  chatId: string
  cwd: string
  request: BrowserShellChatStartRequest
  runId?: string
  sink: RuntimeAgentTurnSink
  browserHarnessControlLease?: SolAgentHostBrowserHarnessControlLease
}

export interface RuntimeAgentTurnSteerInput {
  requestId: string
  message: string
  images?: SolAgentHostImage[]
}

export interface RuntimeAgentTurnAbortInput {
  requestId: string
}

export interface RuntimeManagedAgentExtension {
  id: RuntimeManagedAgentExtensionId
  provider: BrowserShellRuntimeProvider
  rawAdapter: RuntimeManagedAgentRawAdapter
  metadata?: {
    label?: string
    harness?: string
  }
  models?: {
    list(input?: AgentHarnessModelCatalogListInput): AgentHarnessRuntimeProviderModelCatalog
  }
  turn: {
    start(input: RuntimeAgentTurnStartInput): Promise<void>
    steer?(input: RuntimeAgentTurnSteerInput): Promise<void> | void
    abort(input: RuntimeAgentTurnAbortInput): Promise<void> | void
  }
}
