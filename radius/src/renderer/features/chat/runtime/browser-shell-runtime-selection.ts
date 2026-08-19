import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import type { ChatInputModelSelection } from '@inspector/chat-ui'
import { PI_RUNTIME_PROVIDER_ID } from '@shared/chat/contracts'
import { permissionModeFromAgentPermissionSetting } from '@shared/chat/agent-permission-settings'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
} from '@shared/pi/codex-runtime-settings'
import { PI_DEFAULT_INFERENCE_PROVIDER_ID } from '@shared/pi/inference-providers'
import {
  DEFAULT_AGENT_RUNTIME_PROVIDER,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampPermissionModeForRuntimeProvider,
  clampRuntimeSpeedForRuntimeModel,
  credentialSourceForRuntimeModel,
  defaultModelForProvider,
  enabledProviderForModel,
  isRuntimeProvider,
  providerForRuntimeModel,
  runtimeCatalogForProvider,
  runtimeModelForProvider,
} from './browser-shell-runtime-provider-data'

export type BrowserShellRuntimeSelectionPatch = Partial<BrowserShellRuntimeSelection> | null | undefined

export const DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION: BrowserShellRuntimeSelection = {
  provider: DEFAULT_AGENT_RUNTIME_PROVIDER,
  model: defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER),
  credentialSource: credentialSourceForRuntimeModel(
    DEFAULT_AGENT_RUNTIME_PROVIDER,
    defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER),
  ),
  intelligenceLevel: PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  speed: PI_CODEX_DEFAULT_SPEED,
  agentExecutionMode: 'no-project-browsing',
  permissionMode: 'default',
  chatMode: 'agent',
}

export function normalizeBrowserShellRuntimeProvider(
  provider?: BrowserShellRuntimeProvider | null,
): BrowserShellRuntimeProvider {
  const candidate = typeof provider === 'string' && provider.trim().length > 0
    ? provider.trim() as BrowserShellRuntimeProvider
    : undefined
  return candidate ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.provider
}

export function normalizeBrowserShellChatMode(
  mode: BrowserShellChatMode | undefined,
  provider: BrowserShellRuntimeProvider,
): BrowserShellChatMode {
  if (mode !== 'plan') return 'agent'
  if (provider === PI_RUNTIME_PROVIDER_ID) return 'plan'
  return runtimeCatalogForProvider(provider)?.chatModes?.includes('plan') === true ? 'plan' : 'agent'
}

/** Hand-declared new-chat defaults (from ~/.radius/settings.toml), pre-validation. */
export type DeclaredRuntimeDefaults = {
  model?: string
  credentialSource?: string
  intelligenceLevel?: string
  speed?: string
  /** Per-provider permission policy (`[agents.<provider>] permissions`). */
  agentPermissions?: Record<string, string>
}

/**
 * Seed a runtime selection for a new chat from the user's hand-declared
 * defaults, when the declared model still exists in a registered provider's
 * current catalog; otherwise the default provider's catalog default.
 */
export function resolveInitialRuntimeSelection(
  declared?: DeclaredRuntimeDefaults | null,
  options?: { agentExecutionMode?: BrowserShellRuntimeSelection['agentExecutionMode'] },
): BrowserShellRuntimeSelection {
  const declaredProvider = enabledProviderForModel(declared?.model)
  const provider = declaredProvider ?? DEFAULT_AGENT_RUNTIME_PROVIDER
  const model = declaredProvider && declared?.model
    ? runtimeModelForProvider(declaredProvider, declared.model)
    : defaultModelForProvider(provider)
  const credentialSource = provider === PI_RUNTIME_PROVIDER_ID
    ? undefined
    : credentialSourceForRuntimeModel(provider, model) ?? declared?.credentialSource
  return {
    provider,
    model,
    ...(credentialSource ? { credentialSource } : {}),
    intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(model, declared?.intelligenceLevel),
    speed: clampRuntimeSpeedForRuntimeModel(model, declared?.speed),
    agentExecutionMode: options?.agentExecutionMode
      ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.agentExecutionMode,
    permissionMode: clampPermissionModeForRuntimeProvider(
      provider,
      permissionModeFromAgentPermissionSetting(declared?.agentPermissions?.[provider])
        ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.permissionMode,
    ),
    chatMode: DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.chatMode,
  }
}

/**
 * Resolve a conversation's runtime selection from its stored patch plus the
 * declared settings defaults. Until the chat explicitly picks a harness/model
 * (no provider and no model in the patch), its identity is the declared
 * default — model, effort, speed, and per-provider permissions — matching the
 * new-tab and fullscreen chat surfaces; a partial patch (say, a
 * permission-mode tweak) still wins field-wise. Once a harness/model pick is
 * stored, the patch resolves alone and declared defaults stop applying.
 */
export function resolveRuntimeSelectionForConversation(
  patch: BrowserShellRuntimeSelectionPatch,
  declared?: DeclaredRuntimeDefaults | null,
): BrowserShellRuntimeSelection {
  if (patch?.provider || patch?.model) {
    return resolveBrowserShellRuntimeSelection({ patch })
  }
  const seeded = resolveInitialRuntimeSelection(declared)
  return patch
    ? resolveBrowserShellRuntimeSelection({ patch: { ...seeded, ...patch } })
    : seeded
}

export function resolveBrowserShellRuntimeSelection({
  patch,
}: {
  patch?: BrowserShellRuntimeSelectionPatch
} = {}): BrowserShellRuntimeSelection {
  const runtimePatch = patch ?? {}
  const provider = normalizeBrowserShellRuntimeProvider(runtimePatch.provider)
  const model = runtimeModelForProvider(provider, runtimePatch.model, PI_DEFAULT_INFERENCE_PROVIDER_ID)
  const credentialSource = provider === PI_RUNTIME_PROVIDER_ID
    ? undefined
    : credentialSourceForRuntimeModel(provider, model) ?? runtimePatch.credentialSource

  return {
    provider,
    model,
    ...(credentialSource ? { credentialSource } : {}),
    intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(model, runtimePatch.intelligenceLevel),
    speed: clampRuntimeSpeedForRuntimeModel(model, runtimePatch.speed),
    agentExecutionMode: runtimePatch.agentExecutionMode
      ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.agentExecutionMode,
    permissionMode: clampPermissionModeForRuntimeProvider(
      provider,
      runtimePatch.permissionMode ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.permissionMode,
    ),
    chatMode: normalizeBrowserShellChatMode(
      runtimePatch.chatMode ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.chatMode,
      provider,
    ),
    ...(runtimePatch.permissionModeByProvider
      ? { permissionModeByProvider: runtimePatch.permissionModeByProvider }
      : {}),
    ...(typeof runtimePatch.revision === 'number' ? { revision: runtimePatch.revision } : {}),
  }
}

/**
 * Permission mode a chat should use after switching to `nextProvider`: the
 * chat's own remembered pick for that provider when it has one, else the
 * provider's declared default (`[agents.<provider>] permissions`), else the
 * hardcoded default. Same-provider switches keep the current mode.
 */
export function permissionModeForProviderSwitch(
  nextProvider: BrowserShellRuntimeProvider,
  // Only the permission-relevant slice, so callbacks can depend on these
  // scalar fields instead of the whole (revision-churning) runtime object.
  runtime: Pick<BrowserShellRuntimeSelection, 'provider' | 'permissionMode' | 'permissionModeByProvider'>,
  declaredAgentPermissions?: Record<string, string>,
): BrowserShellPermissionMode {
  if (nextProvider === runtime.provider) {
    return clampPermissionModeForRuntimeProvider(
      nextProvider,
      runtime.permissionMode ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.permissionMode ?? 'default',
    )
  }
  return clampPermissionModeForRuntimeProvider(
    nextProvider,
    runtime.permissionModeByProvider?.[nextProvider]
      ?? permissionModeFromAgentPermissionSetting(declaredAgentPermissions?.[nextProvider])
      ?? 'default',
  )
}

export function resolveBrowserShellRuntimeSelectionForModelSelection({
  runtime,
  selection,
  declaredAgentPermissions,
}: {
  runtime: BrowserShellRuntimeSelection
  selection?: ChatInputModelSelection | null
  declaredAgentPermissions?: Record<string, string>
}): BrowserShellRuntimeSelection {
  if (!selection?.model) return runtime

  const inferredProvider = providerForRuntimeModel(selection.model)
  const nextProvider = selection.provider && isRuntimeProvider(selection.provider)
    ? selection.provider
    : inferredProvider && isRuntimeProvider(inferredProvider)
      ? inferredProvider
      : runtime.provider

  return resolveBrowserShellRuntimeSelection({
    patch: {
      ...runtime,
      provider: nextProvider,
      model: selection.model,
      credentialSource: selection.credentialSource,
      intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(
        selection.model,
        runtime.intelligenceLevel,
      ),
      speed: clampRuntimeSpeedForRuntimeModel(selection.model, runtime.speed),
      permissionMode: permissionModeForProviderSwitch(
        nextProvider,
        runtime,
        declaredAgentPermissions,
      ),
    },
  })
}
