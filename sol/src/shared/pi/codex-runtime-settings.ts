export const PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL = 'xhigh'
export const PI_CODEX_DEFAULT_SPEED = 'standard'

export type PiCodexIntelligenceLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
export type PiCodexSpeed = 'standard' | 'fast'

export type PiCodexIntelligenceOption = {
  id: PiCodexIntelligenceLevel
  label: string
}

export type PiCodexSpeedOption = {
  id: PiCodexSpeed
  label: string
  description: string
}

export const PI_CODEX_INTELLIGENCE_OPTIONS: readonly PiCodexIntelligenceOption[] = [
  { id: 'off', label: 'Off' },
  { id: 'minimal', label: 'Minimal' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra High' },
] as const

export const PI_CODEX_SPEED_OPTIONS: readonly PiCodexSpeedOption[] = [
  {
    id: 'standard',
    label: 'Standard',
    description: 'Default speed, normal usage',
  },
  {
    id: 'fast',
    label: 'Fast',
    description: '1.5x speed, increased usage',
  },
] as const

const PI_CODEX_INTELLIGENCE_LEVEL_IDS = new Set(
  PI_CODEX_INTELLIGENCE_OPTIONS.map((option) => option.id),
)
const PI_CODEX_SPEED_IDS = new Set(PI_CODEX_SPEED_OPTIONS.map((option) => option.id))

export function parsePiCodexIntelligenceLevel(
  value?: string | null,
): PiCodexIntelligenceLevel {
  const trimmed = value?.trim()
  if (trimmed && PI_CODEX_INTELLIGENCE_LEVEL_IDS.has(trimmed as PiCodexIntelligenceLevel)) {
    return trimmed as PiCodexIntelligenceLevel
  }
  return PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
}

export function parsePiCodexSpeed(value?: string | null): PiCodexSpeed {
  const trimmed = value?.trim()
  if (trimmed && PI_CODEX_SPEED_IDS.has(trimmed as PiCodexSpeed)) {
    return trimmed as PiCodexSpeed
  }
  return PI_CODEX_DEFAULT_SPEED
}

export function labelForPiCodexIntelligenceLevel(
  level?: string | null,
): string {
  const parsed = parsePiCodexIntelligenceLevel(level)
  return PI_CODEX_INTELLIGENCE_OPTIONS.find((option) => option.id === parsed)?.label ?? 'Extra High'
}
