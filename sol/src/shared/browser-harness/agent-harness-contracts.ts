import type {
  SolAgentHostBrowserHarnessContext,
  SolAgentHostBrowserHarnessControlLease,
  SolAgentHostBrowserHarnessRpcConfig,
} from '@shared/agent-runtime/agent-host-contracts'

export const AGENT_HARNESS_CREATE_SESSION_CHANNEL = 'browser-shell:agent-harness:create-session'
export const AGENT_HARNESS_RELEASE_SESSION_CHANNEL = 'browser-shell:agent-harness:release-session'

export type AgentHarnessCreateSessionRequest = {
  requestId?: string
  turnId?: string
  context?: Partial<SolAgentHostBrowserHarnessContext>
}

export type AgentHarnessCreateSessionResponse =
  | {
      ok: true
      browserHarnessRpc: SolAgentHostBrowserHarnessRpcConfig
      controlLease: SolAgentHostBrowserHarnessControlLease
      context: SolAgentHostBrowserHarnessContext
    }
  | {
      ok: false
      error: string
    }

export type AgentHarnessReleaseSessionRequest = {
  controlLease?: SolAgentHostBrowserHarnessControlLease
}

export type AgentHarnessReleaseSessionResponse = {
  ok: boolean
}
