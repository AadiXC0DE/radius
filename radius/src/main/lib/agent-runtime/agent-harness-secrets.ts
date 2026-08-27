import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { agentHarnessSecretStore, type AgentHarnessSecretStore } from './agent-harness-secret-store.ts'
import {
  getUserClaudeCodeRadiusAuthPath,
  scopeClaudeCodeEnvToHome,
} from '@main/lib/claude-code/user-config.ts'
import {
  getUserCodexAuthPath,
  readUserCodexApiKeyProviderConfig,
  scopeCodexEnvToHome,
} from '@main/lib/codex/user-config.ts'

export const AGENT_HARNESS_API_KEY_FIELD = 'apiKey'

type SecretScope = {
  harnessId: string
  setupLaneId: string
  fieldIds: readonly string[]
}

type MigrationOptions = {
  store?: AgentHarnessSecretStore
  env?: NodeJS.ProcessEnv
}

async function readJsonRecord(path: string): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await fs.readFile(path, 'utf8')) as unknown
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

async function unlinkIfPresent(path: string): Promise<void> {
  try {
    await fs.unlink(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  }
}

function cursorLegacyAuthPath(env: NodeJS.ProcessEnv): string {
  const explicit = env.RADIUS_CURSOR_AGENT_AUTH_FILE?.trim()
  if (explicit) return explicit
  const userDataPath = env.RADIUS_USER_DATA_PATH?.trim()
    || env.BROWSER_SHELL_USER_DATA_DIR?.trim()
    || join(homedir(), '.radius')
  return join(userDataPath, 'cursor-agent-auth.json')
}

async function migrateWholeFileApiKey(args: {
  store: AgentHarnessSecretStore
  harnessId: string
  setupLaneId: string
  path: string
  legacyField: string
}): Promise<void> {
  const reference = { harnessId: args.harnessId, setupLaneId: args.setupLaneId, fieldId: AGENT_HARNESS_API_KEY_FIELD }
  const stored = await args.store.get(reference)
  const record = await readJsonRecord(args.path)
  const legacyValue = record?.[args.legacyField]
  if (!stored && typeof legacyValue === 'string' && legacyValue.trim()) {
    await args.store.set(reference, legacyValue)
  }
  if (await args.store.get(reference)) await unlinkIfPresent(args.path)
}

async function writeJsonRecordOrRemove(path: string, record: Record<string, unknown>): Promise<void> {
  if (Object.keys(record).length === 0) {
    await unlinkIfPresent(path)
    return
  }
  await fs.mkdir(dirname(path), { recursive: true })
  const temporaryPath = `${path}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
  await fs.rename(temporaryPath, path)
  await fs.chmod(path, 0o600).catch(() => {})
}

const CODEX_LEGACY_CREDENTIAL_FIELDS = new Set([
  'OPENAI_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'CODEX_API_KEY',
  'access_token',
  'refresh_token',
  'id_token',
  'account_id',
  'tokens',
  'last_refresh',
  'auth_mode',
])

async function stripCodexLegacyCredentials(env: NodeJS.ProcessEnv): Promise<void> {
  const scopedEnv = scopeCodexEnvToHome('radius-api-key', env)
  const authPath = getUserCodexAuthPath(scopedEnv)
  const provider = await readUserCodexApiKeyProviderConfig(scopedEnv)
  const auth = await readJsonRecord(authPath)
  if (!auth) return
  const recognized = new Set(CODEX_LEGACY_CREDENTIAL_FIELDS)
  recognized.add(provider.apiKeyEnvVar)
  const cleaned = Object.fromEntries(Object.entries(auth).filter(([key]) => !recognized.has(key)))
  if (Object.keys(cleaned).length !== Object.keys(auth).length) {
    await writeJsonRecordOrRemove(authPath, cleaned)
  }
}

async function migrateCodexApiKey(store: AgentHarnessSecretStore, env: NodeJS.ProcessEnv): Promise<void> {
  const setupLaneId = 'codex-api-key'
  const reference = { harnessId: 'codex', setupLaneId, fieldId: AGENT_HARNESS_API_KEY_FIELD }
  const scopedEnv = scopeCodexEnvToHome('radius-api-key', env)
  const authPath = getUserCodexAuthPath(scopedEnv)
  const provider = await readUserCodexApiKeyProviderConfig(scopedEnv)
  const auth = await readJsonRecord(authPath)
  const legacyValue = auth?.[provider.apiKeyEnvVar]
    ?? (provider.providerId === 'openai' ? auth?.OPENAI_API_KEY : undefined)
  if (!await store.get(reference) && typeof legacyValue === 'string' && legacyValue.trim()) {
    await store.set(reference, legacyValue)
  }
  if (await store.get(reference)) await stripCodexLegacyCredentials(env)
}

export async function migrateLegacyAgentHarnessSecrets(
  harnessId: string,
  setupLaneId: string,
  options: MigrationOptions = {},
): Promise<void> {
  const store = options.store ?? agentHarnessSecretStore
  const env = options.env ?? process.env
  if (harnessId === 'cursor' && setupLaneId === 'cursor-api-key') {
    await migrateWholeFileApiKey({
      store,
      harnessId,
      setupLaneId,
      path: cursorLegacyAuthPath(env),
      legacyField: 'apiKey',
    })
    return
  }
  if (harnessId === 'claude-code' && setupLaneId === 'claude-api-key') {
    const scopedEnv = scopeClaudeCodeEnvToHome('radius-api-key', env)
    await migrateWholeFileApiKey({
      store,
      harnessId,
      setupLaneId,
      path: getUserClaudeCodeRadiusAuthPath(scopedEnv),
      legacyField: 'ANTHROPIC_API_KEY',
    })
    return
  }
  if (harnessId === 'codex' && setupLaneId === 'codex-api-key') {
    await migrateCodexApiKey(store, env)
  }
}

export async function readAgentHarnessSecretValues(
  scope: SecretScope,
  options: MigrationOptions = {},
): Promise<Record<string, string>> {
  await migrateLegacyAgentHarnessSecrets(scope.harnessId, scope.setupLaneId, options)
  return await (options.store ?? agentHarnessSecretStore).getLaneSecrets(
    scope.harnessId,
    scope.setupLaneId,
    scope.fieldIds,
  )
}

export async function saveAgentHarnessSecretValues(
  scope: SecretScope,
  values: Record<string, string>,
  options: MigrationOptions = {},
): Promise<void> {
  const store = options.store ?? agentHarnessSecretStore
  for (const fieldId of scope.fieldIds) {
    const value = values[fieldId]?.trim()
    if (value) await store.set({ harnessId: scope.harnessId, setupLaneId: scope.setupLaneId, fieldId }, value)
  }
}

export async function clearAgentHarnessSecretValues(
  scope: SecretScope,
  options: MigrationOptions = {},
): Promise<void> {
  const store = options.store ?? agentHarnessSecretStore
  for (const fieldId of scope.fieldIds) {
    await store.clear({ harnessId: scope.harnessId, setupLaneId: scope.setupLaneId, fieldId })
  }
  const env = options.env ?? process.env
  if (scope.harnessId === 'cursor' && scope.setupLaneId === 'cursor-api-key') {
    await unlinkIfPresent(cursorLegacyAuthPath(env))
  }
  if (scope.harnessId === 'claude-code' && scope.setupLaneId === 'claude-api-key') {
    await unlinkIfPresent(getUserClaudeCodeRadiusAuthPath(scopeClaudeCodeEnvToHome('radius-api-key', env)))
  }
  if (scope.harnessId === 'codex' && scope.setupLaneId === 'codex-api-key') {
    await stripCodexLegacyCredentials(env)
  }
}
