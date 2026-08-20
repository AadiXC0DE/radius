import type { SDKModel } from '@cursor/sdk'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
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

type CursorAuthRecord = {
  apiKey: string
}

function isCursorAuthRecord(value: unknown): value is CursorAuthRecord {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as CursorAuthRecord).apiKey === 'string' &&
    (value as CursorAuthRecord).apiKey.trim().length > 0,
  )
}

function cursorAuthFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.RADIUS_CURSOR_AGENT_AUTH_FILE?.trim()
  if (explicit) return explicit
  const userDataPath = env.RADIUS_USER_DATA_PATH?.trim()
    || env.BROWSER_SHELL_USER_DATA_DIR?.trim()
    || join(homedir(), '.radius')
  return join(userDataPath, 'cursor-agent-auth.json')
}

async function readCursorAuthRecord(env: NodeJS.ProcessEnv = process.env): Promise<CursorAuthRecord | null> {
  const filePath = cursorAuthFilePath(env)
  let raw: string
  try {
    raw = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null
    throw error
  }

  try {
    const parsed = JSON.parse(raw) as unknown
    return isCursorAuthRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function writeCursorAuthRecord(record: CursorAuthRecord, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const filePath = cursorAuthFilePath(env)
  await fs.mkdir(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tempPath, `${JSON.stringify(record, null, 2)}\n`, {
    mode: 0o600,
  })
  await fs.rename(tempPath, filePath)
  await fs.chmod(filePath, 0o600).catch(() => {})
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
  if (source === 'auth-file') return 'Cursor Agent will use the API key saved in its local auth file.'
  return 'Save a Cursor API key to use the Cursor Agent harness.'
}

export async function resolveCursorApiKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CursorApiKeyResolution | null> {
  const stored = await readCursorAuthRecord(env)
  const storedApiKey = stored?.apiKey.trim()
  if (storedApiKey) {
    return {
      apiKey: storedApiKey,
      credentialSource: 'auth-file',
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

export async function saveUserCursorApiKey(apiKey: string): Promise<void> {
  const trimmedApiKey = apiKey.trim()
  if (!trimmedApiKey) {
    throw new Error('Paste a Cursor API key to continue.')
  }

  const { Cursor } = await import('@cursor/sdk')
  await Cursor.me({ apiKey: trimmedApiKey })
  await writeCursorAuthRecord({ apiKey: trimmedApiKey })
}

export async function clearUserCursorApiKey(): Promise<void> {
  await clearCursorAuthRecord()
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
