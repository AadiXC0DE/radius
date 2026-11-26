import type { BrowserShellChatContextPayload } from '@shared/chat/contracts'

export type GenerateTitleOptions = {
  userMessage: string
  maxLength?: number
  context: BrowserShellChatContextPayload
}

export type GenerateTitleResult = {
  title: string | null
  error?: string
}

export type ChatTitleUpdateListener = (sessionId: string, title: string) => void

export type MaybeGenerateConversationTitleOptions = {
  conversationId: string
  currentLabel: string
  context: BrowserShellChatContextPayload
  pendingSeed?: string | null
  userMessage: string
  onTitle: (title: string) => void
}

type PromptApiAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available'

type PromptApiLanguageModelMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type PromptApiLanguageModelCreateOptions = {
  initialPrompts?: PromptApiLanguageModelMessage[]
  signal?: AbortSignal
}

type PromptApiLanguageModelPromptOptions = {
  signal?: AbortSignal
}

type PromptApiLanguageModelContent = {
  type?: string
  value?: unknown
}

type PromptApiLanguageModelSession = {
  prompt: (
    input: string | PromptApiLanguageModelMessage[],
    options?: PromptApiLanguageModelPromptOptions,
  ) => Promise<string | PromptApiLanguageModelContent[]>
  destroy?: () => void
}

type PromptApiLanguageModelConstructor = {
  availability: (options?: Record<string, unknown>) => Promise<PromptApiAvailability>
  create: (options?: PromptApiLanguageModelCreateOptions) => Promise<PromptApiLanguageModelSession>
}

const DEFAULT_TITLE_MAX_LENGTH = 50
const PROMPT_API_TITLE_TIMEOUT_MS = 12_000
const PROMPT_API_MESSAGE_MAX_LENGTH = 500
const CHROMIUM_ECHO_AI_PREFIX = 'On-device model is not available in Chromium, this API is just echoing back the input:'
const PROMPT_API_DEBUG_ECHO_MARKERS = [
  'cpu backend',
  'gpu backend',
  'fastest inference',
  'highest quality',
  'topk:',
  'temp:',
  'system:',
  'user:',
  'model:',
  'user message:',
]
const CHAT_TITLE_SYSTEM_PROMPT =
  'Generate a concise chat title from the user message. Return only the title, no quotes, no markdown, no explanation.'

function getPromptApiLanguageModel(): PromptApiLanguageModelConstructor | null {
  const browserWindow =
    typeof window !== 'undefined' ? (window as Window & { LanguageModel?: unknown }) : undefined
  const candidate =
    (globalThis as { LanguageModel?: unknown }).LanguageModel ??
    browserWindow?.LanguageModel
  if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) return null

  const languageModel = candidate as Partial<PromptApiLanguageModelConstructor>
  if (typeof languageModel.availability !== 'function' || typeof languageModel.create !== 'function') {
    return null
  }
  return languageModel as PromptApiLanguageModelConstructor
}

function extractPromptApiText(result: string | PromptApiLanguageModelContent[]): string | null {
  if (typeof result === 'string') return result
  const text = result
    .map((item) => (item.type === 'text' && typeof item.value === 'string' ? item.value : ''))
    .join(' ')
    .trim()
  return text || null
}

function cleanPromptApiTitle(raw: string, maxLength: number, graphemeSafe = false): string | null {
  if (raw.includes(CHROMIUM_ECHO_AI_PREFIX)) return null
  const lowerRaw = raw.toLowerCase()
  if (lowerRaw.includes(CHAT_TITLE_SYSTEM_PROMPT.toLowerCase())) return null
  if (PROMPT_API_DEBUG_ECHO_MARKERS.some((marker) => lowerRaw.includes(marker))) return null

  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) ?? ''
  const title = firstLine
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^title\s*[:-]\s*/i, '')
    .replace(/^["'`]+|["'`.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) return null
  if (graphemeSafe) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(title),
    ({ segment }) => segment).slice(0, maxLength).join('').trim()
  return title.length > maxLength ? title.slice(0, maxLength).trim() : title
}

// Shared local naming path. Automatic browser metadata must never fall through
// to the hosted chat endpoint (which receives conversation content).
export async function generatePromptApiTitle(
  options: Pick<GenerateTitleOptions, 'userMessage' | 'maxLength'> & {
    systemPrompt?: string
    availableOnly?: boolean
    signal?: AbortSignal
    messageMaxLength?: number
    graphemeSafe?: boolean
  },
): Promise<GenerateTitleResult> {
  const languageModel = getPromptApiLanguageModel()
  if (!languageModel) return { title: null }

  const userMessage = options.userMessage.trim()
  if (!userMessage) return { title: null, error: 'Missing user message' }

  let session: PromptApiLanguageModelSession | null = null
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  try {
    const availability = await languageModel.availability()
    options.signal?.throwIfAborted()
    if (availability === 'unavailable' || (options.availableOnly && availability !== 'available')) {
      return { title: null }
    }

    const abortController = typeof AbortController === 'function' ? new AbortController() : null
    const signal = options.signal && abortController
      ? AbortSignal.any([options.signal, abortController.signal])
      : options.signal ?? abortController?.signal
    timeoutId = setTimeout(() => abortController?.abort(), PROMPT_API_TITLE_TIMEOUT_MS)
    const messageLimit = typeof options.messageMaxLength === 'number' && Number.isFinite(options.messageMaxLength)
      ? Math.min(8_192, Math.max(1, Math.floor(options.messageMaxLength)))
      : PROMPT_API_MESSAGE_MAX_LENGTH
    const truncatedMessage =
      userMessage.length > messageLimit
        ? `${userMessage.slice(0, messageLimit)}...`
        : userMessage

    session = await languageModel.create({
      initialPrompts: [{ role: 'system', content: options.systemPrompt ?? CHAT_TITLE_SYSTEM_PROMPT }],
      ...(signal ? { signal } : {}),
    })
    signal?.throwIfAborted()
    const rawResult = await session.prompt(
      [
        {
          role: 'user',
          content: `User message:\n${truncatedMessage}\n\nTitle:`,
        },
      ],
      signal ? { signal } : undefined,
    )
    const rawTitle = extractPromptApiText(rawResult)
    const echoesCustomPrompt = options.systemPrompt && rawTitle?.toLowerCase().includes(
      options.systemPrompt.split('.')[0].toLowerCase(),
    )
    const title = rawTitle && !echoesCustomPrompt
      ? cleanPromptApiTitle(rawTitle, options.maxLength ?? DEFAULT_TITLE_MAX_LENGTH, options.graphemeSafe) : null
    return { title }
  } catch (error) {
    return { title: null, error: error instanceof Error ? error.message : String(error) }
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    session?.destroy?.()
  }
}

class BrowserShellChatTitleService {
  private listeners = new Set<ChatTitleUpdateListener>()
  private generatedTitles = new Map<string, string>()
  private pendingGenerations = new Set<string>()

  subscribe(listener: ChatTitleUpdateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getTitle(sessionId: string): string | null {
    return this.generatedTitles.get(sessionId) ?? null
  }

  isGenerating(sessionId: string): boolean {
    return this.pendingGenerations.has(sessionId)
  }

  clearTitle(sessionId: string): void {
    this.generatedTitles.delete(sessionId)
  }

  async generateTitle(sessionId: string, options: GenerateTitleOptions): Promise<GenerateTitleResult> {
    if (this.generatedTitles.has(sessionId) || this.pendingGenerations.has(sessionId)) {
      return { title: this.generatedTitles.get(sessionId) ?? null }
    }

    this.pendingGenerations.add(sessionId)
    try {
      const promptApiResult = await generatePromptApiTitle(options)
      if (promptApiResult.title) {
        this.generatedTitles.set(sessionId, promptApiResult.title)
        this.notify(sessionId, promptApiResult.title)
        return promptApiResult
      }

      const result = await window.browserShell.generateChatTitle({
        userMessage: options.userMessage,
        maxLength: options.maxLength,
        context: options.context,
      })
      if (result.title) {
        this.generatedTitles.set(sessionId, result.title)
        this.notify(sessionId, result.title)
      }
      return result
    } catch (error) {
      return { title: null, error: error instanceof Error ? error.message : String(error) }
    } finally {
      this.pendingGenerations.delete(sessionId)
    }
  }

  private notify(sessionId: string, title: string): void {
    for (const listener of this.listeners) {
      listener(sessionId, title)
    }
  }
}

export const browserShellChatTitleService = new BrowserShellChatTitleService()

export async function maybeGenerateConversationTitle({
  conversationId,
  currentLabel,
  context,
  pendingSeed,
  userMessage,
  onTitle,
}: MaybeGenerateConversationTitleOptions): Promise<void> {
  const firstUserMessage = userMessage.trim()
  if (!firstUserMessage) return
  const genericLabels = new Set(['New Chat', 'New chat', 'Chat', firstUserMessage, pendingSeed?.trim()].filter(Boolean))
  const isGenerating = browserShellChatTitleService.isGenerating(conversationId)
  const cachedTitle = browserShellChatTitleService.getTitle(conversationId)
  const genericContainsCurrent = genericLabels.has(currentLabel)
  if (isGenerating) return
  if (cachedTitle) return
  if (!genericContainsCurrent) return

  const result = await browserShellChatTitleService.generateTitle(conversationId, {
    userMessage: firstUserMessage,
    context,
  })
  if (result.title) {
    onTitle(result.title)
  }
}
