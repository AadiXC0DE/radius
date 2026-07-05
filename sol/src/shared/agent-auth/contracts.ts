import type { PiInferenceProviderId } from '@shared/pi/inference-providers'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

export type BrowserShellAgentAuthId = 'pi' | BrowserShellRuntimeProvider | PiInferenceProviderId
export type BrowserShellAgentCredentialSource =
  | 'auth-file'
  | 'environment'
  | 'ambient'
  | 'models-json'
  | 'secure-store'
  | 'none'

export type BrowserShellAgentCredentialType =
  | 'oauth'
  | 'api-key'
  | 'ambient'
  | 'none'

export type BrowserShellAgentAuthStatus = {
  connected: boolean
  source?: BrowserShellAgentAuthId | 'none'
  credentialSource?: BrowserShellAgentCredentialSource
  credentialType?: BrowserShellAgentCredentialType
  error?: string
}

export type BrowserShellAgentAuthStatuses = Record<BrowserShellAgentAuthId, BrowserShellAgentAuthStatus>

export const AGENT_AUTH_GET_STATUSES_CHANNEL = 'browser-shell:agent-auth:get-statuses'
export const AGENT_AUTH_CHANGED_EVENT = 'browser-shell:agent-auth:changed'
