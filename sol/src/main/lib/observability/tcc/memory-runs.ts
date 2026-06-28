import { randomUUID } from 'node:crypto'

import type { RunInput } from '@contextcompany/custom'

import {
  buildPiTccTelemetryMetadata,
  readPiTccCustomEndpoint,
  readPiTccDebugEnabled,
  readPiTccTelemetryApiKey,
  shouldCreatePiTccTelemetrySession,
  type PiTccTelemetryEnv,
  type PiTccTelemetryMetadataContext,
  type PiTccTelemetryUser,
} from './pi-session'

export type MemoryTccPhase = 'stage_one' | 'stage_two'

export type MemoryTccTraceInput = {
  phase: MemoryTccPhase
  runId?: string
  sessionId: string
  systemPrompt?: string
  userPrompt: string
  response: string
  startTime: Date
  endTime: Date
  statusCode?: number
  statusMessage?: string
  selectedModel: NonNullable<PiTccTelemetryMetadataContext['selectedModel']>
  runtimeSettings?: PiTccTelemetryMetadataContext['runtimeSettings']
  metadata?: Record<string, unknown>
  stepPrompt?: string
  stepResponse?: string
  env?: PiTccTelemetryEnv
  user?: PiTccTelemetryUser
}

type TccCustomSdk = Pick<typeof import('@contextcompany/custom'), 'configure' | 'sendRun'>

export function shouldCreateMemoryTccTelemetryRun(
  userPreference: boolean,
  env: PiTccTelemetryEnv = process.env,
): boolean {
  return shouldCreatePiTccTelemetrySession(userPreference, env)
}

function phaseLabel(phase: MemoryTccPhase): string {
  return phase.replace(/_/g, '-')
}

function stringifyMetadataValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function stringifyMetadata(metadata: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(metadata)) {
    const stringValue = stringifyMetadataValue(value)
    if (stringValue !== undefined) result[key] = stringValue
  }
  return result
}

function buildMemoryTccMetadata(input: MemoryTccTraceInput): Record<string, string> {
  const metadata = buildPiTccTelemetryMetadata(input.env, {
    selectedModel: input.selectedModel,
    runtimeSettings: {
      ...input.runtimeSettings,
      purpose: input.runtimeSettings?.purpose ?? `memory-${phaseLabel(input.phase)}`,
    },
    user: input.user,
  })
  return stringifyMetadata({
    ...metadata,
    'tcc.agent': `sol-browser-memory-${phaseLabel(input.phase)}-${input.selectedModel.provider}`,
    product: 'sol',
    agent: 'memory',
    feature: 'memory',
    memoryPhase: input.phase,
    runtimeModel: input.selectedModel.runtimeModelId,
    modelId: input.selectedModel.modelId,
    provider: input.selectedModel.provider,
    ...input.metadata,
  })
}

export function buildMemoryTccRunInput(input: MemoryTccTraceInput): RunInput {
  const statusCode = input.statusCode ?? 0
  const stepPrompt = input.stepPrompt ?? input.userPrompt
  const stepResponse = input.stepResponse ?? input.response
  return {
    runId: input.runId ?? randomUUID(),
    sessionId: input.sessionId,
    conversational: false,
    prompt: {
      user_prompt: input.userPrompt,
      ...(input.systemPrompt ? { system_prompt: input.systemPrompt } : {}),
    },
    response: input.response,
    startTime: input.startTime,
    endTime: input.endTime,
    statusCode,
    ...(input.statusMessage ? { statusMessage: input.statusMessage } : {}),
    metadata: buildMemoryTccMetadata(input),
    steps: [{
      prompt: stepPrompt,
      response: stepResponse,
      startTime: input.startTime,
      endTime: input.endTime,
      statusCode,
      ...(input.statusMessage ? { statusMessage: input.statusMessage } : {}),
      model: {
        requested: input.selectedModel.runtimeModelId,
        used: input.selectedModel.modelId,
      },
    }],
  }
}

function configureMemoryTccSdk(env: PiTccTelemetryEnv, sdk: TccCustomSdk): void {
  const apiKey = readPiTccTelemetryApiKey(env)
  const url = readPiTccCustomEndpoint(env)
  sdk.configure({
    apiKey,
    ...(url ? { url } : {}),
    debug: readPiTccDebugEnabled(env),
  })
}

async function loadTccCustomSdk(): Promise<TccCustomSdk> {
  return await import('@contextcompany/custom')
}

async function readShareChatTelemetryPreference(): Promise<boolean> {
  const { getNativeSettingsPreferences } = await import('../../../features/settings/settings-preferences-store.ts')
  return getNativeSettingsPreferences().shareChatTelemetry
}

async function resolveMemoryTccTelemetryUser(): Promise<PiTccTelemetryUser | undefined> {
  const { resolvePiTccTelemetryUser } = await import('./identity.ts')
  return await resolvePiTccTelemetryUser()
}

export async function recordMemoryTccRun(
  input: MemoryTccTraceInput,
  sdk?: TccCustomSdk,
): Promise<void> {
  const env = input.env ?? process.env
  if (!shouldCreateMemoryTccTelemetryRun(true, env)) return

  try {
    const shareChatTelemetry = await readShareChatTelemetryPreference()
    if (!shouldCreateMemoryTccTelemetryRun(shareChatTelemetry, env)) return

    const resolvedSdk = sdk ?? await loadTccCustomSdk()
    configureMemoryTccSdk(env, resolvedSdk)
    const user = input.user ?? await resolveMemoryTccTelemetryUser()
    await resolvedSdk.sendRun(buildMemoryTccRunInput({ ...input, env, user }))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('[sol-memory] failed to send TCC memory telemetry:', message)
  }
}
