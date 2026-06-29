import type { AgentEvent } from '@inspector/chat-core'
import type {
  BrowserShellChatContextPayload,
  BrowserShellChatEndPayload,
  BrowserShellChatMode,
} from '@shared/chat/contracts'
import type { ParsedPiRuntimeModel } from '@shared/pi/codex-models'
import type { PiCodexIntelligenceLevel, PiCodexSpeed } from '@shared/pi/codex-runtime-settings'

export type SolAgentHostImage = {
  type: 'image'
  data: string
  mimeType: string
}

export type SolAgentHostEnv = Record<string, string | undefined>

export type SolAgentHostBrowserHarnessContext = Pick<
  BrowserShellChatContextPayload,
  | 'identity'
  | 'surfaceMode'
  | 'currentBrowserTab'
  | 'visibleBrowserTabs'
  | 'browserViewContext'
  | 'openBrowserTabs'
  | 'attachedPages'
  | 'browserUrl'
> & {
  controlLease?: SolAgentHostBrowserHarnessControlLease
}

export type SolAgentHostBrowserHarnessControlLease = {
  requestId: string
  turnId: string
  token: string
}

export type SolAgentHostBrowserHarnessRpcConfig = {
  url: string
  token: string
}

export type SolAgentHostPiConfig = {
  cliPath: string
  nodeRuntimeCommand: string
  extensionPath: string
  sessionsRoot: string
  skillPaths?: string[]
  env: SolAgentHostEnv
  browserHarnessRpc?: SolAgentHostBrowserHarnessRpcConfig
}

export type SolAgentHostRuntimeSettings = {
  intelligenceLevel: PiCodexIntelligenceLevel
  speed: PiCodexSpeed
  chatMode: BrowserShellChatMode
  addCoAuthorTrailer: boolean
  purpose?: 'chat' | 'memory-consolidation' | 'title-generation'
  memoryRoot?: string
}

export type SolAgentHostTelemetryUser = {
  userId?: string
  userName?: string
  userEmail?: string
  orgId?: string
  orgName?: string
}

export type SolAgentHostClientMessage =
  | {
      type: 'start_pi_turn'
      requestId: string
      chatId: string
      conversationId: string
      cwd: string
      runId: string
      modelId: string
      selectedModel: ParsedPiRuntimeModel
      runtimeSettings: SolAgentHostRuntimeSettings
      browserHarness: SolAgentHostBrowserHarnessContext
      prompt: string
      /**
       * Memory-summary developer instructions. The host relays these into the
       * Pi runtime options; the Pi runtime extension injects them once per
       * conversation as a persistent custom message (re-materialized after a
       * compaction) instead of baking them into every turn's `prompt`. Omitted
       * when no memory summary is available.
       */
      memoryContext?: string
      images: SolAgentHostImage[]
      telemetryEnabled: boolean
      telemetryUser?: SolAgentHostTelemetryUser
      pi: SolAgentHostPiConfig
    }
  | {
      type: 'prewarm_pi_session'
      chatId: string
      cwd: string
      selectedModel: ParsedPiRuntimeModel
      runtimeSettings: SolAgentHostRuntimeSettings
      pi: SolAgentHostPiConfig
    }
  | {
      type: 'generate_pi_title'
      requestId: string
      chatId: string
      cwd: string
      selectedModel: ParsedPiRuntimeModel
      runtimeSettings: SolAgentHostRuntimeSettings
      prompt: string
      pi: SolAgentHostPiConfig
    }
  | {
      type: 'abort_pi_turn'
      requestId: string
    }
  | {
      type: 'steer_pi_turn'
      requestId: string
      message: string
      images?: SolAgentHostImage[]
    }
  | {
      type: 'reset_idle_pi_sessions'
    }
  | {
      type: 'ping'
      requestId: string
    }

export type SolAgentHostServerMessage =
  | {
      type: 'ready'
    }
  | {
      type: 'pong'
      requestId: string
    }
  | {
      type: 'pi_event'
      requestId: string
      modelId: string
      event: AgentEvent
    }
  | {
      type: 'pi_auth_fallback'
      requestId: string
      conversationId: string
      message: string
    }
  | {
      type: 'pi_turn_end'
      requestId: string
      payload: BrowserShellChatEndPayload
    }
  | {
      type: 'pi_title_generated'
      requestId: string
      title: string | null
      error?: string
    }
  | {
      type: 'error'
      requestId?: string
      message: string
    }
  | {
      type: 'host_diagnostic'
      kind: 'fatal-signal-listener-blocked' | 'pi-exited-abnormally'
      processName: 'agent-host' | 'pi'
      message: string
      extra?: Record<string, string | number | boolean | null>
    }
