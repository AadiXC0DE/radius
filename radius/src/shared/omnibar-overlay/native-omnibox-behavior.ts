export const NATIVE_OMNIBOX_MAX_VISIBLE_SUGGESTIONS = 8

export interface NativeOmniboxScopeIdentity {
  keyword?: string | null
  label?: string | null
  placeholder?: string | null
}

export function normalizeNativeOmniboxExternalText(value: string): string {
  return value.trim().replace(/[\r\n\t]+/g, ' ')
}

export function nativeOmniboxDisplayCandidates(value: string): string[] {
  const normalized = normalizeNativeOmniboxExternalText(value)
  if (!normalized) return []
  const candidates = [normalized]
  const schemeIndex = normalized.indexOf('://')
  const withoutScheme = schemeIndex >= 0
    ? normalized.slice(schemeIndex + 3)
    : normalized
  if (!candidates.includes(withoutScheme)) candidates.push(withoutScheme)
  if (withoutScheme.startsWith('www.') && withoutScheme.length > 4) {
    const withoutWww = withoutScheme.slice(4)
    if (!candidates.includes(withoutWww)) candidates.push(withoutWww)
  }
  return candidates
}

export function nativeOmniboxInlineCompletionSuffix(
  fullValue: string,
  typedValue: string,
): string {
  if (!typedValue) return ''
  const lowerTyped = typedValue.toLowerCase()
  for (const candidate of nativeOmniboxDisplayCandidates(fullValue)) {
    if (
      candidate.length > typedValue.length &&
      candidate.slice(0, typedValue.length).toLowerCase() === lowerTyped
    ) {
      return candidate.slice(typedValue.length)
    }
  }
  return ''
}

export function shouldPreserveNativeOmniboxInlineCompletion(input: {
  defaultMatchChanged: boolean
  inlineActive: boolean
  typedDisplay: string | null | undefined
  inlineDisplay: string | null | undefined
}): boolean {
  const typedDisplay = input.typedDisplay ?? ''
  const inlineDisplay = input.inlineDisplay ?? ''
  return (
    !input.defaultMatchChanged &&
    input.inlineActive &&
    typedDisplay.length > 0 &&
    inlineDisplay.length > typedDisplay.length &&
    inlineDisplay.startsWith(typedDisplay)
  )
}

export function nativeOmniboxScopeIdentityMatches(
  current: NativeOmniboxScopeIdentity | null | undefined,
  next: NativeOmniboxScopeIdentity | null | undefined,
): boolean {
  return (
    (current?.keyword ?? '') === (next?.keyword ?? '') &&
    (current?.label ?? '') === (next?.label ?? '') &&
    (current?.placeholder ?? '') === (next?.placeholder ?? '')
  )
}

function validSequence(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null
}

export class NativeOmniboxResultSequenceGate {
  private sessionId: string | null = null
  private lastAppliedSequence: number | null = null

  shouldApply(sessionId: string | null | undefined, sequence: number | null | undefined): boolean {
    const normalizedSessionId = sessionId?.trim() || null
    const normalizedSequence = validSequence(sequence)
    if (normalizedSessionId && normalizedSessionId !== this.sessionId) {
      this.sessionId = normalizedSessionId
      this.lastAppliedSequence = null
    }
    if (normalizedSequence === null) return true
    if (
      this.lastAppliedSequence !== null &&
      normalizedSequence <= this.lastAppliedSequence
    ) return false
    this.lastAppliedSequence = normalizedSequence
    return true
  }

  reset(): void {
    this.sessionId = null
    this.lastAppliedSequence = null
  }
}
