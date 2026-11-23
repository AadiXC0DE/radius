import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'
import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  createNewtabPresentationSeed,
  type NewtabPresentationSeed,
} from '@shared/internal-pages/newtab-presentation-seed'
import type { SettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import thinkingLevelIndicator from '@inspector/chat-core/thinking-level-indicator'
import { runtimeModelIconName } from '@renderer/features/chat/runtime/runtime-model-icon'
import {
  resolveBrowserShellRuntimeSelection,
  resolveInitialRuntimeSelection,
} from '@renderer/features/chat/runtime/browser-shell-runtime-selection'
import {
  intelligenceOptionsForRuntimeModel,
  modelsForProvider,
  shouldShowIntelligenceControlForRuntimeModel,
  speedOptionsForRuntimeModel,
} from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'

const { thinkingLevelIndicatorState } = thinkingLevelIndicator

export function presentationRuntimeForSelection(
  selection: BrowserShellRuntimeSelection,
): NewtabPresentationSeed['runtime'] {
  const modelLabel = modelsForProvider(selection.provider)
    .find((model) => model.id === selection.model)?.label ?? selection.model
  const intelligenceOptions = intelligenceOptionsForRuntimeModel(selection.model)
  const intelligenceLabel = intelligenceOptions
    .find((option) => option.id === selection.intelligenceLevel)?.label ?? selection.intelligenceLevel
  const intelligenceIndicator = thinkingLevelIndicatorState(
    selection.intelligenceLevel,
    intelligenceOptions,
  )
  return {
    selection,
    modelLabel,
    modelIcon: runtimeModelIconName(selection),
    intelligenceLabel,
    intelligenceBars: intelligenceIndicator.filledBars,
    intelligenceTotalBars: intelligenceIndicator.totalBars,
    showIntelligence: shouldShowIntelligenceControlForRuntimeModel(selection.model),
    showSpeed: speedOptionsForRuntimeModel(selection.model)
      .some((option) => option.id === 'fast'),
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
