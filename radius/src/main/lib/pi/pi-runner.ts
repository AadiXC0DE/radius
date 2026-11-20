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
  parsePiRuntimeModelForDefaultProvider,
  PI_AZURE_OPENAI_CONFIGURE_MODEL_ID,
  type ParsedPiRuntimeModel,
} from '@shared/pi/codex-models'
import {
  getPiInferenceProviderDefinition,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
} from '@shared/pi/inference-providers'
import {
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'

import { forgetProvidedTabContext } from '@main/lib/content-fetch/provided-tab-context'
import { attachResolvedTabContextToRequest } from '@main/lib/content-fetch/resolve-tab-attachments'
import { buildBrowserHarnessPromptHint } from '@main/features/browser-harness/register-browser-harness-feature'
import { radiusAgentHostManager } from '@main/lib/agent-runtime/host/agent-host-manager'
import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
  RadiusAgentHostImage,
} from '@shared/agent-runtime/agent-host-contracts'
import {
  extractCurrentUserText,
  prepareBrowserShellTurn,
  type PreparedBrowserShellTurn,
} from '@main/lib/pi/pi-prompt-builder'
import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import { getBundledPiCliPath } from './pi-cli'
import {
  ensurePiProviderModelsConfig,
  hasPiProviderAuth,
} from './pi-auth'
import { isPiAuthError } from './pi-event-normalizer'
import { buildPiPrompt } from './pi-prompt'

function parseRuntimeModelForCurrentDefault(value?: string | null): ParsedPiRuntimeModel {
  return parsePiRuntimeModelForDefaultProvider(value, PI_DEFAULT_INFERENCE_PROVIDER_ID)
}

type PiRun = {
  requestId: string
  aborted: boolean
}

type PiRuntimeSettings = {
  intelligenceLevel: PiCodexIntelligenceLevel
  speed: PiCodexSpeed
  chatMode: BrowserShellChatMode
  addCoAuthorTrailer: boolean
}

interface RunOptions {
  requestId: string
  chatId: string
  cwd: string
  environment?: Record<string, string>
  request: BrowserShellChatStartRequest
  runId?: string
  sink: PiChatSink
  browserHarnessControlLease?: RadiusAgentHostBrowserHarnessControlLease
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

function parsePiRuntimeSettingsFromRuntime(runtime: BrowserShellRuntimeSelection): PiRuntimeSettings {
  const preferences = getNativeSettingsPreferences()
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
    addCoAuthorTrailer: preferences.addCoAuthorTrailer,
  }
}

function parsePiRuntimeSettings(request: BrowserShellChatStartRequest): PiRuntimeSettings {
  const preferences = getNativeSettingsPreferences()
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
    addCoAuthorTrailer: preferences.addCoAuthorTrailer,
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
  controlLease?: RadiusAgentHostBrowserHarnessControlLease,
): RadiusAgentHostBrowserHarnessContext {
  const chatRequest = request.request
  return {
    identity: request.context.identity,
    surfaceMode: chatRequest.surfaceMode ?? request.context.surfaceMode,
    currentBrowserTab: chatRequest.currentBrowserTab ?? request.context.currentBrowserTab,
    visibleBrowserTabs: chatRequest.visibleBrowserTabs?.length
      ? chatRequest.visibleBrowserTabs
      : request.context.visibleBrowserTabs,
    browserViewContext: chatRequest.browserViewContext ?? request.context.browserViewContext,
    openBrowserTabs: chatRequest.openBrowserTabs?.length
      ? chatRequest.openBrowserTabs
      : request.context.openBrowserTabs,
    attachedPages: chatRequest.attachedPages?.length
      ? chatRequest.attachedPages
      : request.context.attachedPages,
    browserUrl: chatRequest.browserUrl ?? request.context.browserUrl,
    ...(controlLease ? { controlLease } : {}),
  }
}

function toPiImages(
  preparedRequest: PreparedBrowserShellTurn,
): RadiusAgentHostImage[] {
  return preparedRequest.images.map((image) => ({
    type: 'image' as const,
    data: image.base64Data,
    mimeType: image.mimeType,
  }))
}

/** Resolves attached pages; the returned function records that the turn delivered them. */
async function resolveAttachmentContext(request: BrowserShellChatStartRequest): Promise<() => void> {
  return await attachResolvedTabContextToRequest(request, { conversationId: request.conversationId })
}

/**
 * Agent sessions are dropped along with whatever history they held, so no
 * conversation can be assumed to still have the page content it was given.
 */
function resetIdleSessions(): void {
  radiusAgentHostManager.resetIdlePiSessions()
  forgetProvidedTabContext()
}

export async function runPiChat(opts: RunOptions): Promise<void> {
  const { requestId, chatId, cwd, request } = opts
  const selectedModel = parseRuntimeModelForCurrentDefault(
    request.context.runtime.model?.trim() || request.request.model?.trim(),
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
      resetIdleSessions()
      if (selectedModel.modelId === PI_AZURE_OPENAI_CONFIGURE_MODEL_ID) {
        const message = 'Configure an Azure OpenAI deployment in Settings > Agents before starting the selected agent harness.'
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
      const message = `Connect ${provider.label} in Settings > Agents before starting the selected agent harness.`
      sink.authFallback(message)
      sink.end({
        ok: false,
        reason: 'error',
        message,
      })
      return
    }

    const commitTabContext = await resolveAttachmentContext(request)
    let compacted = false
    const browserHarness = toBrowserHarnessContext(request, opts.browserHarnessControlLease)
    const currentUserText = extractCurrentUserText(request)
    const [preparedRequest, browserHarnessHint] = await Promise.all([
      prepareBrowserShellTurn(request, cwd),
      buildBrowserHarnessPromptHint(browserHarness, currentUserText),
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
    if (preparedRequest.ignoredFileAttachmentCount > 0) {
      console.warn(
        `[browser-shell:pi] ignored ${preparedRequest.ignoredFileAttachmentCount} file attachment(s) with unsupported data.`,
      )
    }

    const preferences = getNativeSettingsPreferences()
    const hideReasoningEvents = preferences.hideReasoningEvents

    const end = await radiusAgentHostManager.startPiTurn({
      requestId,
      chatId,
      conversationId: request.conversationId,
      cwd,
      environment: opts.environment,
      runId,
      modelId,
      selectedModel,
      runtimeSettings,
      browserHarness,
      prompt: buildPiPrompt(preparedRequest, browserHarnessHint),
      images: toPiImages(preparedRequest),
    }, {
      onEvent: (event, eventModelId) => {
        if (event.type === 'tool_call' && event.tool?.kind === 'compaction') {
          // The history was just summarised; page content sent earlier, or
          // with this turn, may no longer be in it word for word.
          compacted = true
          forgetProvidedTabContext(request.conversationId)
        }
        if (hideReasoningEvents && event.type === 'thinking') return

        sink.emitEvent(event, eventModelId)
      },
      onAuthFallback: (message) => {
        sink.authFallback(message)
      },
    })

    if (end.ok && !compacted) commitTabContext()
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
  radiusAgentHostManager.abortPiTurn(requestId)
}

export async function steerPiRun(requestId: string, message: string, images?: RadiusAgentHostImage[]): Promise<void> {
  await radiusAgentHostManager.steerPiTurn(requestId, message, images)
}

export function hasActivePiRuns(): boolean { return activeRuns.size > 0 }

export function resetIdlePiSessions(): void {
  resetIdleSessions()
}

export async function generatePiChatTitle(options: GeneratePiChatTitleOptions): Promise<string | null> {
  if (!getBundledPiCliPath()) {
    throw new Error(
      'Bundled inference provider agent is not installed in this build. Install dependencies so @earendil-works/pi-coding-agent is available.',
    )
  }

  const runtime = options.context.runtime
  const selectedModel = parseRuntimeModelForCurrentDefault(runtime.model?.trim())
  if (!await hasPiProviderAuth(selectedModel.provider)) {
    const provider = getPiInferenceProviderDefinition(selectedModel.provider)
    throw new Error(`Connect ${provider.label} in Settings > Agents before generating chat titles.`)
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

  const title = await radiusAgentHostManager.generatePiTitle({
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
    const selectedModel = parseRuntimeModelForCurrentDefault(request.runtime.model?.trim())
    if (selectedModel.provider === PI_AZURE_OPENAI_PROVIDER_ID) {
      await ensurePiProviderModelsConfig(PI_AZURE_OPENAI_PROVIDER_ID)
      resetIdleSessions()
      if (selectedModel.modelId === PI_AZURE_OPENAI_CONFIGURE_MODEL_ID) {
        return { success: true, alreadyWarmed: false }
      }
    }
    await radiusAgentHostManager.prewarmPiSession({
      chatId,
      cwd,
      selectedModel,
      runtimeSettings: clampPiRuntimeSettingsForModel(
        parsePiRuntimeSettingsFromRuntime(request.runtime),
        selectedModel,
      ),
    })
  } else {
    await radiusAgentHostManager.prewarm()
  }
  return { success: true, alreadyWarmed: false }
}
