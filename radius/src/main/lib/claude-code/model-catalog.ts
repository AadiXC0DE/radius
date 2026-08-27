import { readFile } from 'node:fs/promises'

import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'

import type {
  AgentHarnessModelCatalogListInput,
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '@shared/agent-runtime/harness-model-catalog.ts'
import { AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION } from '@shared/agent-runtime/harness-model-catalog.ts'
import {
  claudeCodeCredentialSourceForPreferences,
  createClaudeCodeModelCatalog,
} from '@shared/claude-code/claude-code-model-catalog.ts'
import {
  CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE,
  CLAUDE_CODE_MODELS,
  claudeCodeRuntimeModelId,
  type ClaudeCodeModelDefinition,
  type ClaudeCodeCredentialSource,
} from '@shared/claude-code/claude-code-runtime.ts'

import { ClaudeCodeSdkClient, type ClaudeCodeSdkClientOptions } from './sdk-client.ts'
import { createAgentHarnessModelCatalogFingerprint } from '@main/lib/agent-runtime/model-catalog-fingerprint.ts'
import { buildClaudeCodeEnv, getUserClaudeCodeSettingsPath } from './user-config.ts'

type ClaudeModelListClient = Pick<ClaudeCodeSdkClient, 'supportedModels' | 'close'>

export type ClaudeCodeModelCatalogDependencies = {
  createClient?: (options: ClaudeCodeSdkClientOptions) => ClaudeModelListClient
  cwd?: string
  env?: NodeJS.ProcessEnv
}

function credentialSourceForInput(
  input: AgentHarnessModelCatalogListInput,
): ClaudeCodeCredentialSource {
  if (input.setupLaneId === 'claude-api-key') return CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE
  return claudeCodeCredentialSourceForPreferences(input.preferences)
}

function normalizedClaudeModelIdentity(value: string | undefined): string | undefined {
  const normalized = value
    ?.replace(/\[[^\]]+\]$/g, '')
    .replace(/-\d{8}$/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  return normalized || undefined
}

function discoveredModelLabel(
  model: ModelInfo,
  value: string,
  definition: ClaudeCodeModelDefinition | undefined,
): string {
  const displayName = model.displayName?.trim() || value
  if (!definition) return displayName

  const contextSuffix = displayName.match(/\[([^\]]+)\]$/)?.[1]
  const knownIdentities = [
    value,
    model.resolvedModel,
    definition.modelId,
    definition.sdkModel,
    definition.canonicalModelId,
  ].map(normalizedClaudeModelIdentity)
  if (knownIdentities.includes(normalizedClaudeModelIdentity(displayName))) {
    return contextSuffix
      ? `${definition.label} (${contextSuffix.toUpperCase()} context)`
      : definition.label
  }

  const canonicalParts = definition.label.match(/^(.*?)(\s+\d+(?:\.\d+)*)$/)
  if (!canonicalParts) return displayName
  const family = canonicalParts[1]
  const familyPattern = new RegExp(`^${family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|\\s|\\()`, 'i')
  const familyMatch = displayName.match(familyPattern)
  if (!familyMatch) return displayName

  const qualifier = displayName
    .slice(familyMatch[0].length)
    .replace(/^\s+\d+(?:\.\d+)*/, '')
  return `${definition.label}${qualifier}`
}

function discoveredModelOption(
  model: ModelInfo,
  credentialSource: ClaudeCodeCredentialSource,
  isDefault: boolean,
): AgentHarnessRuntimeModelOption | null {
  const value = model.value?.trim()
  if (!value) return null
  const supportedThinkingLevels = model.supportedEffortLevels?.length
    ? [...new Set(model.supportedEffortLevels)]
    : undefined
  const identities = [model.resolvedModel, model.value]
    .filter((candidate): candidate is string => Boolean(candidate?.trim()))
    .map(normalizedClaudeModelIdentity)
  const definition = CLAUDE_CODE_MODELS.find((candidate) => {
    const definitionIdentities = [candidate.modelId, candidate.sdkModel, candidate.canonicalModelId]
      .map(normalizedClaudeModelIdentity)
    return definitionIdentities.some((identity) => identities.includes(identity))
  })
  return {
    id: claudeCodeRuntimeModelId(value),
    runtimeModelId: value,
    providerModelId: value,
    ...(definition ? { canonicalModelId: definition.canonicalModelId } : {}),
    ...(model.resolvedModel?.trim() ? { resolvedModelId: model.resolvedModel.trim() } : {}),
    alias: Boolean(model.resolvedModel?.trim() && model.resolvedModel.trim() !== value),
    label: discoveredModelLabel(model, value, definition),
    ...(model.description?.trim() ? { description: model.description.trim() } : {}),
    thinking: model.supportsEffort === true || model.supportsAdaptiveThinking === true,
    ...(supportedThinkingLevels ? { supportedThinkingLevels } : {}),
    supportsPrioritySpeed: model.supportsFastMode === true,
    credentialSource,
    providerDefault: isDefault,
    available: true,
    hidden: false,
    ...(isDefault ? { rank: 'Default' } : {}),
  }
}

export async function fetchClaudeCodeModelCatalog(
  input: AgentHarnessModelCatalogListInput = {},
  dependencies: ClaudeCodeModelCatalogDependencies = {},
): Promise<AgentHarnessRuntimeProviderModelCatalog> {
  const credentialSource = credentialSourceForInput(input)
  const fallback = createClaudeCodeModelCatalog(input.preferences)
  const setupLaneId = input.setupLaneId
    ?? (credentialSource === CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE ? 'claude-api-key' : 'claude-cli')
  const env = await buildClaudeCodeEnv({
    env: dependencies.env,
    activeSetupLaneId: setupLaneId,
    secretValues: input.secretValues,
  })
  const settingsContents = await readFile(getUserClaudeCodeSettingsPath(env), 'utf8').catch(() => '')
  const cacheFingerprint = createAgentHarnessModelCatalogFingerprint({
    schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
    runtime: '@anthropic-ai/claude-agent-sdk@0.3.219',
    credentialSource,
    setupLaneId,
    settingsContents,
    providerMode: {
      bedrock: env.CLAUDE_CODE_USE_BEDROCK,
      foundry: env.CLAUDE_CODE_USE_FOUNDRY,
      vertex: env.CLAUDE_CODE_USE_VERTEX,
    },
    endpoint: env.ANTHROPIC_BASE_URL,
  })
  const clientOptions: ClaudeCodeSdkClientOptions = {
    ...(dependencies.cwd ? { cwd: dependencies.cwd } : {}),
    env,
    sdkOptions: { settingSources: ['user', 'project', 'local'] },
  }
  const client = dependencies.createClient?.(clientOptions) ?? new ClaudeCodeSdkClient(clientOptions)
  try {
    const discovered = await client.supportedModels()
    const defaultAlias = discovered.find((model) => model.value === 'default')
    const concrete = discovered.filter((model) => model.value !== 'default')
    const source = concrete.length > 0
      ? concrete
      : defaultAlias
        ? [{
            ...defaultAlias,
            value: defaultAlias.resolvedModel ?? defaultAlias.value,
            displayName: defaultAlias.resolvedModel ?? defaultAlias.displayName,
          }]
        : []
    const resolvedDefaultIndex = defaultAlias?.resolvedModel
      ? source.findIndex((model) => model.resolvedModel === defaultAlias.resolvedModel)
      : -1
    const defaultIndex = resolvedDefaultIndex >= 0 ? resolvedDefaultIndex : 0
    const models = source.flatMap((model, index) => {
      const isDefault = index === defaultIndex
      const option = discoveredModelOption(model, credentialSource, isDefault)
      return option ? [option] : []
    })
    if (models.length === 0) throw new Error('Claude CLI returned no available models.')
    const providerDefaultModel = models.find((model) => model.providerDefault)?.id ?? models[0].id
    return {
      ...fallback,
      schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
      cacheFingerprint,
      credentialSource,
      providerDefaultModel,
      ...(defaultAlias ? { nativeConfigDefaultModel: providerDefaultModel } : {}),
      defaultModel: providerDefaultModel,
      models,
    }
  } finally {
    client.close()
  }
}
