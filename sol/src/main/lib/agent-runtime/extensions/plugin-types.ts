import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

import type {
  RuntimeManagedAgentExtension,
  RuntimeManagedAgentExtensionId,
  RuntimeManagedAgentRawAdapter,
} from './types.ts'

export type AgentHarnessExtensionKind = 'agent-harness'
export type AgentHarnessCapability =
  | 'chat.turn.start'
  | 'chat.turn.steer'
  | 'chat.turn.abort'
  | 'auth.pi-managed-chatgpt'
  | 'browser.dynamic-tools'
  | 'permissions.sol-ui'
  | (string & {})

export interface AgentHarnessBinaryReference {
  agent: string
  versionSource?: string
}

export interface AgentHarnessManifest {
  schemaVersion: 1
  id: RuntimeManagedAgentExtensionId
  kind: AgentHarnessExtensionKind
  version: string
  entry: string
  runtime: {
    provider: BrowserShellRuntimeProvider
    rawAdapter: RuntimeManagedAgentRawAdapter
    label?: string
    harness?: string
  }
  capabilities?: readonly AgentHarnessCapability[]
  binaries?: readonly AgentHarnessBinaryReference[]
}

export type AgentHarnessHostLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface AgentHarnessHostApi {
  apiVersion: 1
  environment: 'main'
  extensionId: RuntimeManagedAgentExtensionId
  hasCapability(capability: AgentHarnessCapability): boolean
  requireCapability(capability: AgentHarnessCapability): void
  log(level: AgentHarnessHostLogLevel, message: string, details?: Record<string, unknown>): void
}

export interface AgentHarnessExtensionModule {
  activate(host: AgentHarnessHostApi, manifest: AgentHarnessManifest): RuntimeManagedAgentExtension
}

export interface BundledAgentHarnessExtensionDefinition {
  manifestYaml: string
  module: AgentHarnessExtensionModule
  sourceLabel: string
}

export type AgentHarnessTrustLevel = 'bundled' | 'dev' | 'signed'
export type AgentHarnessActivationMode = 'main-process-bundled' | 'external-process-required'

export interface AgentHarnessExtensionDescriptor {
  manifest: AgentHarnessManifest
  manifestPath?: string
  sourceLabel: string
  trustLevel: AgentHarnessTrustLevel
  activationMode: AgentHarnessActivationMode
}
