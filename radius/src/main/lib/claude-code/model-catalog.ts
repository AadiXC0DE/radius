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

import { ensureClaudeCodeExecutable } from './binary.ts'
import { ClaudeCodeSdkClient, type ClaudeCodeSdkClientOptions } from './sdk-client.ts'
import { createAgentHarnessModelCatalogFingerprint } from '@main/lib/agent-runtime/model-catalog-fingerprint.ts'
import { buildClaudeCodeEnv, getUserClaudeCodeSettingsPath } from './user-config.ts'

type ClaudeModelListClient = Pick<ClaudeCodeSdkClient, 'supportedModels' | 'close'>
type AnthropicCatalogModel = {
  id: string
  display_name?: string
}
type AnthropicModelListClient = {
  models: {
    list(
      params?: { limit?: number },
      options?: { timeout?: number; maxRetries?: number },
    ): AsyncIterable<AnthropicCatalogModel>
  }
}

export type ClaudeCodeModelCatalogDependencies = {
  createClient?: (options: ClaudeCodeSdkClientOptions) => ClaudeModelListClient
  createAnthropicClient?: (options: { apiKey: string; baseURL?: string }) => AnthropicModelListClient
  ensureExecutable?: () => Promise<string>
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

// Families come from the static model definitions, so this stays tiny.
const familyPatterns = new Map<string, RegExp>()

function familyPatternFor(family: string): RegExp {
  let pattern = familyPatterns.get(family)
  if (!pattern) {
    pattern = new RegExp(`^${family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|\\s|\\()`, 'i')
    familyPatterns.set(family, pattern)
  }
  return pattern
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
  const familyMatch = displayName.match(familyPatternFor(family))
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

function definitionForModelIdentity(identity: string): ClaudeCodeModelDefinition | undefined {
  const normalizedIdentity = normalizedClaudeModelIdentity(identity)
  if (!normalizedIdentity) return undefined
  return CLAUDE_CODE_MODELS.find((definition) => (
    [definition.modelId, definition.sdkModel, definition.canonicalModelId]
      .map(normalizedClaudeModelIdentity)
      .includes(normalizedIdentity)
  ))
}

async function fetchAnthropicApiKeyModels(
  apiKey: string,
  baseURL: string | undefined,
  fallback: AgentHarnessRuntimeProviderModelCatalog,
  credentialSource: ClaudeCodeCredentialSource,
  createClient?: ClaudeCodeModelCatalogDependencies['createAnthropicClient'],
): Promise<AgentHarnessRuntimeModelOption[]> {
  const client = createClient?.({ apiKey, ...(baseURL ? { baseURL } : {}) })
    ?? new (await import('@anthropic-ai/sdk')).default({
      apiKey,
      ...(baseURL ? { baseURL } : {}),
    })
  const availableByCanonicalId = new Map<string, AnthropicCatalogModel>()
  for await (const model of client.models.list(
    { limit: 100 },
    { timeout: 10_000, maxRetries: 0 },
  )) {
    const definition = definitionForModelIdentity(model.id)
    if (definition && !availableByCanonicalId.has(definition.canonicalModelId)) {
      availableByCanonicalId.set(definition.canonicalModelId, model)
    }
  }

  return fallback.models.flatMap((model) => {
    const canonicalModelId = model.canonicalModelId
    const providerModel = canonicalModelId
      ? availableByCanonicalId.get(canonicalModelId)
      : undefined
    if (!providerModel) return []
    return [{
      ...model,
      providerModelId: providerModel.id,
      resolvedModelId: providerModel.id,
      alias: providerModel.id !== model.runtimeModelId,
      credentialSource,
      available: true,
      hidden: false,
    }]
  })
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
  const credentialFingerprint = credentialSource === CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE
    ? createAgentHarnessModelCatalogFingerprint({ apiKey: env.ANTHROPIC_API_KEY ?? '' })
    : undefined
  const cacheFingerprint = createAgentHarnessModelCatalogFingerprint({
    schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
    runtime: '@anthropic-ai/claude-agent-sdk@0.3.330',
    catalogPolicy: credentialSource === CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE
      ? 'anthropic-models-api-intersect-runtime-v1'
      : 'claude-code-supported-models-v1',
    credentialSource,
    credentialFingerprint,
    setupLaneId,
    settingsContents,
    providerMode: {
      bedrock: env.CLAUDE_CODE_USE_BEDROCK,
      foundry: env.CLAUDE_CODE_USE_FOUNDRY,
      vertex: env.CLAUDE_CODE_USE_VERTEX,
    },
    endpoint: env.ANTHROPIC_BASE_URL,
  })
  if (credentialSource === CLAUDE_CODE_API_KEY_CREDENTIAL_SOURCE) {
    const apiKey = env.ANTHROPIC_API_KEY?.trim()
    if (!apiKey) throw new Error('Anthropic API key is required to list available Claude models.')
    const models = await fetchAnthropicApiKeyModels(
      apiKey,
      env.ANTHROPIC_BASE_URL,
      fallback,
      credentialSource,
      dependencies.createAnthropicClient,
    )
    if (models.length === 0) throw new Error('Anthropic returned no models supported by the pinned Claude Code runtime.')
    const providerDefaultModel = models.find((model) => model.providerDefault)?.id ?? models[0].id
    return {
      ...fallback,
      schemaVersion: AGENT_HARNESS_MODEL_CATALOG_SCHEMA_VERSION,
      cacheFingerprint,
      credentialSource,
      providerDefaultModel,
      defaultModel: providerDefaultModel,
      models: models.map((model) => ({ ...model, providerDefault: model.id === providerDefaultModel })),
    }
  }

  const executablePath = await (dependencies.ensureExecutable?.() ?? ensureClaudeCodeExecutable())
  const clientOptions: ClaudeCodeSdkClientOptions = {
    ...(dependencies.cwd ? { cwd: dependencies.cwd } : {}),
    env,
    executablePath,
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
