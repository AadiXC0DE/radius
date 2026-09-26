import type {
  OmnibarOverlayInputEvent,
  OmnibarOverlaySelectedSuggestion,
  OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function parseSelectedSuggestion(value: unknown): OmnibarOverlaySelectedSuggestion | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const id = optionalString(candidate.id)
  const rawIndex = candidate.index
  if (!id || typeof rawIndex !== 'number' || !Number.isInteger(rawIndex) || rawIndex < 0) {
    return null
  }
  const requestId = optionalString(candidate.requestId)
  const type = optionalString(candidate.type)
  const nativeLineIndex =
    typeof candidate.nativeLineIndex === 'number' &&
    Number.isInteger(candidate.nativeLineIndex) &&
    candidate.nativeLineIndex >= 0
      ? candidate.nativeLineIndex
      : undefined
  const actionIndex =
    typeof candidate.actionIndex === 'number' &&
    Number.isInteger(candidate.actionIndex) &&
    candidate.actionIndex >= 0
      ? candidate.actionIndex
      : undefined
  const tabSwitchConfirmed = candidate.tabSwitchConfirmed === true
  return {
    id,
    index: rawIndex,
    ...(actionIndex !== undefined ? { actionIndex } : {}),
    ...(tabSwitchConfirmed ? { tabSwitchConfirmed } : {}),
    ...(requestId ? { requestId } : {}),
    ...(typeof candidate.url === 'string' ? { url: candidate.url } : {}),
    ...(typeof candidate.fillIntoEdit === 'string' ? { fillIntoEdit: candidate.fillIntoEdit } : {}),
    ...(type ? { type } : {}),
    ...(nativeLineIndex !== undefined ? { nativeLineIndex } : {}),
  }
}

export function parseNativeOmnibarResponse(json: string): OmnibarOverlayShowResponse {
  try {
    const parsed = JSON.parse(json) as Partial<OmnibarOverlayShowResponse>
    const rawAction = parsed.action as string | undefined
    const action =
      rawAction === 'submit' ||
      rawAction === 'chat' ||
      rawAction === 'dismiss' ||
      rawAction === 'fallback'
        ? rawAction
        : 'dismiss'
    return {
      action,
      value: typeof parsed.value === 'string' ? parsed.value : null,
      selectedSuggestion: parseSelectedSuggestion(parsed.selectedSuggestion),
      ...(parsed.commandHeld === true ? { commandHeld: true } : {}),
    }
  } catch {
    return {
      action: 'dismiss',
      value: null,
      selectedSuggestion: null,
    }
  }
}

export function parseNativeOmnibarInputEvent(
  json: string,
  fallbackPromptId: string,
): OmnibarOverlayInputEvent {
  try {
    const parsed = JSON.parse(json) as {
      promptId?: unknown
      value?: unknown
      type?: unknown
      keywordHintActivated?: unknown
      preventInlineAutocomplete?: unknown
      selectedSuggestion?: unknown
    }
    const rawType = parsed.type
    const type =
      rawType === 'delete-suggestion' || rawType === 'selection' || rawType === 'input'
        ? rawType
        : 'input'
    const selectedSuggestion = parseSelectedSuggestion(parsed.selectedSuggestion)
    return {
      promptId: typeof parsed.promptId === 'string' ? parsed.promptId : fallbackPromptId,
      value: typeof parsed.value === 'string' ? parsed.value : '',
      type,
      keywordHintActivated: parsed.keywordHintActivated === true,
      preventInlineAutocomplete: parsed.preventInlineAutocomplete === true,
      ...(selectedSuggestion ? { selectedSuggestion } : {}),
    }
  } catch {
    return { promptId: fallbackPromptId, value: '', type: 'input' }
  }
}
