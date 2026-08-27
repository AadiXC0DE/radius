import type { SDKModel } from '@cursor/sdk'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
  curateCursorAgentModelOptions,
} from '@shared/cursor/cursor-agent-model-catalog'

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

function cursorAuthFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.RADIUS_CURSOR_AGENT_AUTH_FILE?.trim()
  if (explicit) return explicit
  const userDataPath = env.RADIUS_USER_DATA_PATH?.trim()
    || env.BROWSER_SHELL_USER_DATA_DIR?.trim()
    || join(homedir(), '.radius')
  return join(userDataPath, 'cursor-agent-auth.json')
}

async function clearCursorAuthRecord(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  try {
    await fs.unlink(cursorAuthFilePath(env))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  }
}

function nonEmptyEnv(name: string, env: NodeJS.ProcessEnv): string | null {
  const value = env[name]?.trim()
  return value || null
}

function cursorAuthDescription(source: BrowserShellAgentCredentialSource): string {
  if (source === 'environment') return 'Cursor Agent will read CURSOR_API_KEY from the environment.'
  if (source === 'secure-store') return 'Cursor Agent will use the API key encrypted by Radius.'
  return 'Save a Cursor API key to use the Cursor Agent harness.'
}

export async function resolveCursorApiKey(
  secretValues: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<CursorApiKeyResolution | null> {
  const storedApiKey = secretValues.apiKey?.trim()
  if (storedApiKey) {
    return {
      apiKey: storedApiKey,
      credentialSource: 'secure-store',
    }
  }
  const envApiKey = nonEmptyEnv('CURSOR_API_KEY', env)
  return envApiKey
    ? {
      apiKey: envApiKey,
      credentialSource: 'environment',
    }
    : null
}

export async function validateUserCursorApiKey(apiKey: string): Promise<void> {
  const trimmedApiKey = apiKey.trim()
  if (!trimmedApiKey) {
    throw new Error('Paste a Cursor API key to continue.')
  }

  const { Cursor } = await import('@cursor/sdk')
  await Cursor.me({ apiKey: trimmedApiKey })
}

export async function clearUserCursorApiKey(): Promise<void> {
  await clearCursorAuthRecord()
}

export async function getUserCursorConfigStatus(
  secretValues: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<CursorUserConfigStatus> {
  const resolved = await resolveCursorApiKey(secretValues, env)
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
  const options = curateCursorAgentModelOptions(models
    .filter((model) => typeof model.id === 'string' && model.id.trim().length > 0)
    .map(modelOptionFromCursorModel))
  const fallbackOptions = options.length > 0 ? options : CURSOR_AGENT_FALLBACK_MODELS
  const defaultModel = fallbackOptions.some((model) => model.id === CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID)
    ? CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID
    : fallbackOptions[0]?.id ?? CURSOR_AGENT_DEFAULT_RUNTIME_MODEL_ID

  return {
    provider: CURSOR_AGENT_PROVIDER_ID,
    harnessId: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    credentialSource: CURSOR_AGENT_API_KEY_CREDENTIAL_SOURCE,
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
