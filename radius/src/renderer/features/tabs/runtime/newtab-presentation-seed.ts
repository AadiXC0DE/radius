import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  createNewtabPresentationSeed,
  type NewtabPresentationSeed,
} from '@shared/internal-pages/newtab-presentation-seed'
import type { SettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import {
  resolveBrowserShellRuntimeSelection,
  resolveInitialRuntimeSelection,
} from '@renderer/features/chat/runtime/browser-shell-runtime-selection'
import {
  intelligenceOptionsForRuntimeModel,
  modelsForProvider,
  shouldShowIntelligenceControlForRuntimeModel,
} from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'

const INTELLIGENCE_BAR_COUNTS: Readonly<Record<string, number>> = {
  off: 0,
  minimal: 0,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 4,
}

function presentationRuntimeForSelection(
  selection: BrowserShellRuntimeSelection,
): NewtabPresentationSeed['runtime'] {
  const modelLabel = modelsForProvider(selection.provider)
    .find((model) => model.id === selection.model)?.label ?? selection.model
  const intelligenceOptions = intelligenceOptionsForRuntimeModel(selection.model)
  const intelligenceLabel = intelligenceOptions
    .find((option) => option.id === selection.intelligenceLevel)?.label ?? selection.intelligenceLevel
  const explicitBars = INTELLIGENCE_BAR_COUNTS[selection.intelligenceLevel.trim().toLowerCase()]
  const optionIndex = intelligenceOptions.findIndex((option) => option.id === selection.intelligenceLevel)
  const intelligenceBars = explicitBars ?? Math.max(1, optionIndex + 1)
  return {
    selection,
    modelLabel,
    intelligenceLabel,
    intelligenceBars,
    showIntelligence: shouldShowIntelligenceControlForRuntimeModel(selection.model),
  }
}

export function newtabPresentationSeedWithRuntimePatch(
  seed: NewtabPresentationSeed,
  patch: Partial<BrowserShellRuntimeSelection>,
): NewtabPresentationSeed {
  const selection = resolveBrowserShellRuntimeSelection({
    patch: {
      ...seed.runtime.selection,
      ...patch,
    },
  })
  return createNewtabPresentationSeed({
    profile: seed.profile,
    runtime: presentationRuntimeForSelection(selection),
  })
}

export function buildNewtabPresentationSeed(
  profile: BrowserShellProfileRecord,
  settingsPreferences: SettingsPreferencesSnapshot,
  agentAuthStatuses?: BrowserShellAgentAuthStatuses | null,
): NewtabPresentationSeed {
  const profileColor = resolveProfileColor(profile)
  const selection = resolveInitialRuntimeSelection(settingsPreferences.declaredChatDefaults, {
    agentExecutionMode: 'project',
    agentAuthStatuses,
  })

  return createNewtabPresentationSeed({
    profile: {
      id: profile.id,
      colorId: profileColor.id,
      colorHex: profileColor.hex,
      offTheRecord: profile.offTheRecord === true,
    },
    runtime: presentationRuntimeForSelection(selection),
  })
}
