import type { SDKModel } from '@cursor/sdk'
import type {
  BrowserShellAgentCredentialSource,
  BrowserShellAgentCredentialType,
} from '@shared/agent-auth/contracts'
import type {
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '@shared/agent-runtime/harness-model-catalog'
import {
  CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID,
  CURSOR_AGENT_PROVIDER_ID,
  cursorAgentRuntimeModelId,
} from '@shared/cursor/cursor-agent-runtime'
import {
  CURSOR_AGENT_COMPOSER_CONTROLS,
  CURSOR_AGENT_FALLBACK_MODELS,
} from '@shared/cursor/cursor-agent-model-catalog'
import { SecureJsonStore } from '@main/lib/storage/secure-json-store.ts'
import { SecureJsonStoreTimeoutError } from '@main/lib/storage/secure-json-store-timeout.ts'

export interface CursorUserConfigStatus {
  connected: boolean
  credentialSource: BrowserShellAgentCredentialSource
  credentialType: BrowserShellAgentCredentialType
  description: string
  providerLabel: string
  authLabel: string
}

export interface CursorApiKeyResolution {
  apiKey: string
  credentialSource: BrowserShellAgentCredentialSource
}

type CursorAuthRecord = {
  apiKey: string
}

const cursorAuthStore = new SecureJsonStore<CursorAuthRecord>({
  fileName: 'cursor-agent-auth.json',
  validate(value): value is CursorAuthRecord {
    return Boolean(
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as CursorAuthRecord).apiKey === 'string' &&
      (value as CursorAuthRecord).apiKey.trim().length > 0,
    )
  },
})

function nonEmptyEnv(name: string, env: NodeJS.ProcessEnv): string | null {
  const value = env[name]?.trim()
  return value || null
}

function cursorAuthDescription(source: BrowserShellAgentCredentialSource): string {
  if (source === 'environment') return 'Cursor Agent will read CURSOR_API_KEY from the environment.'
  if (source === 'secure-store') return 'Cursor Agent will use the API key saved in Sol settings.'
  return 'Save a Cursor API key to use the Cursor Agent harness.'
}

export async function resolveCursorApiKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CursorApiKeyResolution | null> {
  const envApiKey = nonEmptyEnv('CURSOR_API_KEY', env)
  if (envApiKey) {
    return {
      apiKey: envApiKey,
      credentialSource: 'environment',
    }
  }
  if (env.SOL_CURSOR_AGENT_REQUIRE_SCOPED_API_KEY === '1') {
    return null
  }
  let stored: CursorAuthRecord | null
  try {
    stored = await cursorAuthStore.load()
  } catch (error) {
    // Keychain too slow to decrypt the stored key right now — resolve as
    // "no key" for this call; the store retains the file and the next load
    // retries the decrypt.
    if (error instanceof SecureJsonStoreTimeoutError) return null
    throw error
  }
  const apiKey = stored?.apiKey.trim()
  return apiKey
    ? {
      apiKey,
      credentialSource: 'secure-store',
    }
    : null
}

export async function saveUserCursorApiKey(apiKey: string): Promise<void> {
  const trimmedApiKey = apiKey.trim()
  if (!trimmedApiKey) {
    throw new Error('Paste a Cursor API key to continue.')
  }

  const { Cursor } = await import('@cursor/sdk')
  await Cursor.me({ apiKey: trimmedApiKey })
  await cursorAuthStore.save({ apiKey: trimmedApiKey })
}

export async function clearUserCursorApiKey(): Promise<void> {
  await cursorAuthStore.clear()
}

export async function getUserCursorConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CursorUserConfigStatus> {
  const resolved = await resolveCursorApiKey(env)
  const credentialType: BrowserShellAgentCredentialType = resolved ? 'api-key' : 'none'
  const credentialSource: BrowserShellAgentCredentialSource = resolved?.credentialSource ?? 'none'
  return {
    connected: Boolean(resolved),
    credentialSource,
    credentialType,
    description: cursorAuthDescription(credentialSource),
    providerLabel: 'Cursor',
    authLabel: resolved ? 'API key' : 'Not configured',
  }
}

function modelOptionFromCursorModel(model: SDKModel): AgentHarnessRuntimeModelOption {
  return {
    id: cursorAgentRuntimeModelId(model.id),
    label: model.displayName?.trim() || model.id,
    ...(model.description?.trim() ? { description: model.description.trim() } : {}),
    supportsPrioritySpeed: false,
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
  }
}

export async function fetchCursorAgentModelCatalog(
  apiKey: string,
): Promise<AgentHarnessRuntimeProviderModelCatalog> {
  const { Cursor } = await import('@cursor/sdk')
  const models = await Cursor.models.list({ apiKey })
  const options = models
    .filter((model) => typeof model.id === 'string' && model.id.trim().length > 0)
    .map(modelOptionFromCursorModel)
  const fallbackOptions = options.length > 0 ? options : CURSOR_AGENT_FALLBACK_MODELS
  const defaultModel = fallbackOptions.some((model) => model.id === CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID)
    ? CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID
    : fallbackOptions[0]?.id ?? CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID

  return {
    provider: CURSOR_AGENT_PROVIDER_ID,
    harnessId: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    defaultModel,
    chatModes: ['agent', 'plan'],
    composerControls: CURSOR_AGENT_COMPOSER_CONTROLS,
    capabilities: {
      images: true,
      attachments: true,
      pdfs: true,
    },
    models: fallbackOptions,
  }
}
