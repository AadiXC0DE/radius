import { randomUUID } from 'node:crypto'

import type { AgentEvent } from '@inspector/chat-core'
import {
  type BrowserShellChatMode,
  type BrowserShellChatEndPayload,
  type BrowserShellChatPrewarmRequest,
  type BrowserShellChatPrewarmResponse,
  type BrowserShellRuntimeSelection,
  type BrowserShellChatStartRequest,
} from '@shared/chat/contracts'
import {
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
  parsePiRuntimeModel,
  PI_AZURE_OPENAI_CONFIGURE_MODEL_ID,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  type ParsedPiRuntimeModel,
} from '@shared/pi/codex-models'
import {
  getPiInferenceProviderDefinition,
} from '@shared/pi/inference-providers'
import {
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'

import { resolveTabAttachments } from '@main/lib/content-fetch/resolve-tab-attachments'
import { buildBrowserHarnessPromptHint } from '@main/features/browser-harness/register-browser-harness-feature'
import { solAgentHostManager } from '@main/lib/agent-runtime/host/agent-host-manager'
import { shouldEnablePiTccTelemetry } from '@main/lib/agent-runtime/host/pi-tcc-telemetry'
import { getCurrentUser, getWorkOSAccessTokenState } from '@main/lib/auth/workos-token-storage'
import type {
  SolAgentHostBrowserHarnessContext,
  SolAgentHostBrowserHarnessControlLease,
  SolAgentHostImage,
  SolAgentHostTelemetryUser,
} from '@shared/agent-runtime/agent-host-contracts'
import {
  prepareBrowserShellTurn,
  type PreparedBrowserShellTurn,
} from '@main/lib/pi/pi-prompt-builder'
import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import { getBundledPiCliPath } from './pi-cli'
import {
  ensurePiProviderModelsConfig,
  hasPiProviderAuth,
  PI_AZURE_OPENAI_PROVIDER_ID,
} from './pi-auth'
import { isPiAuthError } from './pi-event-normalizer'
import { buildPiPrompt } from './pi-prompt'

type PiRun = {
  requestId: string
  aborted: boolean
}

type PiRuntimeSettings = {
  intelligenceLevel: PiCodexIntelligenceLevel
  speed: PiCodexSpeed
  chatMode: BrowserShellChatMode
}

interface RunOptions {
  requestId: string
  chatId: string
  cwd: string
  request: BrowserShellChatStartRequest
  runId?: string
  sink: PiChatSink
  browserHarnessControlLease?: SolAgentHostBrowserHarnessControlLease
}

export interface PiChatSink {
  emitEvent(event: AgentEvent, modelId: string): void
  end(payload: BrowserShellChatEndPayload): void
  authFallback(message: string): void
}

export type GeneratePiChatTitleOptions = {
  requestId: string
  conversationId: string
  cwd: string
  context: BrowserShellChatStartRequest['context']
  userMessage: string
}

interface ActiveRun {
  run?: PiRun
}

const activeRuns = new Map<string, ActiveRun>()
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'proton.me',
  'protonmail.com',
])

function parsePiRuntimeSettingsFromRuntime(runtime: BrowserShellRuntimeSelection): PiRuntimeSettings {
  return {
    intelligenceLevel: parsePiCodexIntelligenceLevel(
      typeof runtime.intelligenceLevel === 'string'
        ? runtime.intelligenceLevel
        : PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
    ),
    speed: parsePiCodexSpeed(
      typeof runtime.speed === 'string'
        ? runtime.speed
        : PI_CODEX_DEFAULT_SPEED,
    ),
    chatMode: runtime.chatMode === 'plan' ? 'plan' : 'agent',
  }
}

function parsePiRuntimeSettings(request: BrowserShellChatStartRequest): PiRuntimeSettings {
  const requestExtras = request.request as {
    intelligenceLevel?: unknown
    speed?: unknown
  }
  const runtime = request.context.runtime as {
    intelligenceLevel?: unknown
    speed?: unknown
  }
  return {
    intelligenceLevel: parsePiCodexIntelligenceLevel(
      typeof runtime.intelligenceLevel === 'string'
        ? runtime.intelligenceLevel
        : typeof requestExtras.intelligenceLevel === 'string'
          ? requestExtras.intelligenceLevel
          : PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
    ),
    speed: parsePiCodexSpeed(
      typeof runtime.speed === 'string'
        ? runtime.speed
        : typeof requestExtras.speed === 'string'
          ? requestExtras.speed
          : PI_CODEX_DEFAULT_SPEED,
    ),
    chatMode: request.context.runtime.chatMode === 'plan' ? 'plan' : 'agent',
  }
}

function clampPiRuntimeSettingsForModel(
  settings: PiRuntimeSettings,
  selectedModel: ParsedPiRuntimeModel,
): PiRuntimeSettings {
  return {
    ...settings,
    intelligenceLevel: clampPiCodexIntelligenceLevelForRuntimeModel(
      selectedModel.runtimeModelId,
      settings.intelligenceLevel,
    ),
    speed: clampPiCodexSpeedForRuntimeModel(selectedModel.runtimeModelId, settings.speed),
  }
}

function toBrowserHarnessContext(
  request: BrowserShellChatStartRequest,
  controlLease?: SolAgentHostBrowserHarnessControlLease,
): SolAgentHostBrowserHarnessContext {
  const chatRequest = request.request
  return {
    identity: request.context.identity,
    currentBrowserTab: chatRequest.currentBrowserTab ?? request.context.currentBrowserTab,
    openBrowserTabs: chatRequest.openBrowserTabs?.length
      ? chatRequest.openBrowserTabs
      : request.context.openBrowserTabs,
    browserUrl: chatRequest.browserUrl ?? request.context.browserUrl,
    ...(controlLease ? { controlLease } : {}),
  }
}

function toPiImages(
  preparedRequest: PreparedBrowserShellTurn,
): SolAgentHostImage[] {
  return preparedRequest.images.map((image) => ({
    type: 'image' as const,
    data: image.base64Data,
    mimeType: image.mimeType,
  }))
}

async function resolveAttachmentContext(request: BrowserShellChatStartRequest): Promise<void> {
  const tabAttachmentDescriptors = (request.request as { tabAttachments?: unknown }).tabAttachments
  if (!Array.isArray(tabAttachmentDescriptors) || tabAttachmentDescriptors.length === 0) return

  const resolved = await resolveTabAttachments(tabAttachmentDescriptors as Parameters<typeof resolveTabAttachments>[0], {
    partition: request.context.identity.browsingSessionId ?? request.context.identity.profileId ?? undefined,
    conversationId: request.conversationId,
  })
  ;(request.request as { resolvedTabAttachments?: unknown }).resolvedTabAttachments = resolved
}

function decodeJwtPayload(token: string | undefined): Record<string, unknown> | null {
  if (!token) return null
  const [, payload] = token.split('.')
  if (!payload) return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function compactString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function emailDomain(email: string | undefined): string | undefined {
  const compact = compactString(email)?.toLowerCase()
  if (!compact) return undefined
  const at = compact.lastIndexOf('@')
  if (at < 0) return undefined
  const domain = compact.slice(at + 1).replace(/\.+$/g, '')
  return domain && !PUBLIC_EMAIL_DOMAINS.has(domain) ? domain : undefined
}

async function resolvePiTccTelemetryUser(): Promise<SolAgentHostTelemetryUser | undefined> {
  const tokenState = await getWorkOSAccessTokenState().catch(() => null)
  const claims = tokenState?.authenticated ? decodeJwtPayload(tokenState.accessToken) : null
  const currentUser = getCurrentUser()
  const userId = compactString(currentUser?.id) ?? compactString(claims?.sub)
  const userEmail = (
    compactString(currentUser?.email)
    ?? compactString(claims?.email)
  )?.toLowerCase()
  const fullName = [compactString(currentUser?.firstName), compactString(currentUser?.lastName)]
    .filter(Boolean)
    .join(' ')
  const userName = compactString(currentUser?.name) ?? compactString(fullName) ?? userEmail
  const orgClaim = compactString(claims?.org_id)
  const domain = emailDomain(userEmail)
  const orgId = orgClaim ?? (domain ? `domain:${domain}` : undefined)
  const orgName = domain
  if (!userId && !userEmail && !orgId) return undefined
  return {
    userId,
    userName: compactString(userName),
    userEmail,
    orgId,
    orgName,
  }
}

export async function runPiChat(opts: RunOptions): Promise<void> {
  const { requestId, chatId, cwd, request } = opts
  const selectedModel = parsePiRuntimeModel(
    request.context.runtime.model?.trim() || request.request.model?.trim() || PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  )
  const runtimeSettings = clampPiRuntimeSettingsForModel(parsePiRuntimeSettings(request), selectedModel)
  const modelId = selectedModel.runtimeModelId
  const runId = opts.runId ?? `pi-run-${randomUUID()}`
  const active: ActiveRun = {}
  activeRuns.set(requestId, active)
  const run: PiRun = {
    requestId,
    aborted: false,
  }
  active.run = run
  const sink = opts.sink

  try {
    if (selectedModel.provider === PI_AZURE_OPENAI_PROVIDER_ID) {
      await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID)
      solAgentHostManager.resetIdlePiSessions()
      if (selectedModel.modelId === PI_AZURE_OPENAI_CONFIGURE_MODEL_ID) {
        const message = 'Configure an Azure OpenAI deployment in Settings > Chat before starting the Pi agent.'
        sink.authFallback(message)
        sink.end({
          ok: false,
          reason: 'error',
          message,
        })
        return
      }
    }

    if (!await hasPiProviderAuth(selectedModel.provider)) {
      const provider = getPiInferenceProviderDefinition(selectedModel.provider)
      const message = `Connect ${provider.label} in Settings > Chat before starting the Pi agent.`
      sink.authFallback(message)
      sink.end({
        ok: false,
        reason: 'error',
        message,
      })
      return
    }

    await resolveAttachmentContext(request)
    const browserHarness = toBrowserHarnessContext(request, opts.browserHarnessControlLease)
    const [preparedRequest, browserHarnessHint] = await Promise.all([
      prepareBrowserShellTurn(request, cwd),
      buildBrowserHarnessPromptHint(browserHarness),
    ])
    if (!preparedRequest) {
      sink.end({
        ok: false,
        reason: 'error',
        message: 'Cannot start an empty chat turn.',
      })
      return
    }

    if (preparedRequest.ignoredImageAttachmentCount > 0) {
      console.warn(
        `[browser-shell:pi] ignored ${preparedRequest.ignoredImageAttachmentCount} image attachment(s) with unsupported data.`,
      )
    }

    const end = await solAgentHostManager.startPiTurn({
      requestId,
      chatId,
      conversationId: request.conversationId,
      cwd,
      runId,
      modelId,
      selectedModel,
      runtimeSettings,
      browserHarness,
      prompt: buildPiPrompt(preparedRequest, browserHarnessHint),
      images: toPiImages(preparedRequest),
      telemetryEnabled: shouldEnablePiTccTelemetry(getNativeSettingsPreferences().shareChatTelemetry),
      telemetryUser: await resolvePiTccTelemetryUser(),
    }, {
      onEvent: (event, eventModelId) => {
        sink.emitEvent(event, eventModelId)
      },
      onAuthFallback: (message) => {
        sink.authFallback(message)
      },
    })

    sink.end(end)
  } catch (err) {
    const isAbort = run.aborted === true
    const message = err instanceof Error ? err.message : String(err)
    if (!isAbort) {
      if (isPiAuthError(message)) {
        sink.authFallback(message)
      }
      sink.emitEvent({
        type: 'error',
        runId,
        timestampMs: Date.now(),
        message,
        raw: { __adapter: 'pi', error: message },
        __adapter: 'pi',
      }, modelId)
      sink.emitEvent({
        type: 'result',
        runId,
        timestampMs: Date.now(),
        exitCode: 1,
        raw: { __adapter: 'pi', error: message },
        __adapter: 'pi',
      }, modelId)
    }
    sink.end({
      ok: false,
      reason: isAbort ? 'aborted' : 'error',
      message: isAbort ? undefined : message,
    })
  } finally {
    activeRuns.delete(requestId)
  }
}

export function abortPiRun(requestId: string): void {
  const active = activeRuns.get(requestId)
  if (!active?.run) return
  const { run } = active
  run.aborted = true
  solAgentHostManager.abortPiTurn(requestId)
}

export function steerPiRun(requestId: string, message: string, images?: SolAgentHostImage[]): void {
  solAgentHostManager.steerPiTurn(requestId, message, images)
}

export function resetIdlePiSessions(): void {
  solAgentHostManager.resetIdlePiSessions()
}

export async function generatePiChatTitle(options: GeneratePiChatTitleOptions): Promise<string | null> {
  if (!getBundledPiCliPath()) {
    throw new Error(
      'Bundled inference provider agent is not installed in this build. Install dependencies so @earendil-works/pi-coding-agent is available.',
    )
  }

  const runtime = options.context.runtime
  const selectedModel = parsePiRuntimeModel(runtime.model?.trim() || PI_CODEX_DEFAULT_RUNTIME_MODEL_ID)
  if (!await hasPiProviderAuth(selectedModel.provider)) {
    const provider = getPiInferenceProviderDefinition(selectedModel.provider)
    throw new Error(`Connect ${provider.label} in Settings > Chat before generating chat titles.`)
  }

  const titlePrompt = [
    'Generate a short, descriptive title for this chat conversation.',
    'Rules:',
    '- Use 3-6 words.',
    '- Return only the title.',
    '- Do not wrap it in quotes.',
    '- Do not add punctuation at the end.',
    '',
    'First user message:',
    options.userMessage,
  ].join('\n')

  const title = await solAgentHostManager.generatePiTitle({
    requestId: options.requestId,
    chatId: `title:${options.conversationId}:${options.requestId}`,
    cwd: options.cwd,
    selectedModel,
    runtimeSettings: {
      ...parsePiRuntimeSettingsFromRuntime(runtime),
      purpose: 'title-generation',
    },
    prompt: titlePrompt,
  })
  return title
}

export async function prewarmPi(request?: BrowserShellChatPrewarmRequest): Promise<BrowserShellChatPrewarmResponse> {
  if (!getBundledPiCliPath()) {
    throw new Error(
      'Bundled inference provider agent is not installed in this build. Install dependencies so @earendil-works/pi-coding-agent is available.',
    )
  }
  const cwd = request?.identity.projectPath?.trim() || request?.identity.cwdPath?.trim()
  const chatId = request?.sessionId?.trim()
  if (request && cwd && chatId) {
    const selectedModel = parsePiRuntimeModel(
      request.runtime.model?.trim() || PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
    )
    if (selectedModel.provider === PI_AZURE_OPENAI_PROVIDER_ID) {
      await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID)
      solAgentHostManager.resetIdlePiSessions()
      if (selectedModel.modelId === PI_AZURE_OPENAI_CONFIGURE_MODEL_ID) {
        return { success: true, alreadyWarmed: false }
      }
    }
    await solAgentHostManager.prewarmPiSession({
      chatId,
      cwd,
      selectedModel,
      runtimeSettings: clampPiRuntimeSettingsForModel(
        parsePiRuntimeSettingsFromRuntime(request.runtime),
        selectedModel,
      ),
    })
  } else {
    await solAgentHostManager.prewarm()
  }
  return { success: true, alreadyWarmed: false }
}
