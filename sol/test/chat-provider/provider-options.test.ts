import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  defaultRuntimeModelForPiInferenceProvider,
} from '../../src/shared/pi/codex-models.ts'
import type { PiInferenceProviderId } from '../../src/shared/pi/inference-providers.ts'
import {
  resolveBrowserShellRuntimeSelection,
  resolveDefaultProjectBrowserShellRuntimeSelection,
  resolveRuntimeModelForDefaultInferenceProvider,
} from '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
import {
  CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
} from '../../src/shared/codex/codex-bridge-runtime.ts'
import {
  defaultModelOptionForInferenceProvider,
  modelIdForInferenceProvider,
  modelOptionsForInferenceProvider,
} from '../../src/renderer/internal-pages/newtab/helpers/control-options.ts'
import {
  settingsPreferencesRuntimeSignature,
  settingsPreferencesSnapshotFromPreferences,
} from '../../src/renderer/features/settings/state/settings-preferences-store.ts'

const runtimeProvidersPath = join(
  import.meta.dirname,
  '../../src/renderer/features/chat/runtime/browser-shell-runtime-providers.ts',
)
const runtimeProviderDataPath = join(
  import.meta.dirname,
  '../../src/renderer/features/chat/runtime/browser-shell-runtime-provider-data.ts',
)
const codexModelCatalogPath = join(
  import.meta.dirname,
  '../../src/shared/codex/codex-bridge-model-catalog.ts',
)

test('legacy Pi model resolver still follows the current settings inference provider', () => {
  const defaultInferenceProvider = 'anthropic' as PiInferenceProviderId

  assert.equal(
    resolveRuntimeModelForDefaultInferenceProvider(PI_CODEX_DEFAULT_RUNTIME_MODEL_ID, defaultInferenceProvider),
    PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID,
  )
})

test('browser-shell runtime selection defaults to the bundled Codex harness', () => {
  assert.equal(
    resolveBrowserShellRuntimeSelection().provider,
    CODEX_BRIDGE_PROVIDER_ID,
  )
  assert.equal(
    resolveBrowserShellRuntimeSelection().model,
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.equal(
    resolveBrowserShellRuntimeSelection().credentialSource,
    CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE,
  )
})

test('default project runtime selection starts Codex instead of exposing Pi as an agent', () => {
  const defaultInferenceProvider = 'deepseek' as PiInferenceProviderId
  const deepseekDefaultModel = defaultRuntimeModelForPiInferenceProvider(defaultInferenceProvider)

  assert.match(deepseekDefaultModel, /^deepseek\//)
  assert.equal(
    resolveRuntimeModelForDefaultInferenceProvider(PI_CODEX_DEFAULT_RUNTIME_MODEL_ID, defaultInferenceProvider),
    deepseekDefaultModel,
  )
  assert.equal(
    resolveDefaultProjectBrowserShellRuntimeSelection(defaultInferenceProvider).provider,
    CODEX_BRIDGE_PROVIDER_ID,
  )
  assert.equal(
    resolveDefaultProjectBrowserShellRuntimeSelection(defaultInferenceProvider).model,
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.equal(
    resolveDefaultProjectBrowserShellRuntimeSelection(defaultInferenceProvider).agentExecutionMode,
    'project',
  )
})

test('existing Pi runtime patches remain on the internal runtime', () => {
  const defaultInferenceProvider = 'deepseek' as PiInferenceProviderId
  const deepseekDefaultModel = defaultRuntimeModelForPiInferenceProvider(defaultInferenceProvider)

  assert.equal(
    resolveBrowserShellRuntimeSelection({
      patch: {
        provider: 'pi',
        model: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
      },
      defaultInferenceProvider,
    }).provider,
    'pi',
  )
  assert.equal(
    resolveBrowserShellRuntimeSelection({
      patch: {
        provider: 'pi',
        model: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
      },
      defaultInferenceProvider,
    }).model,
    deepseekDefaultModel,
  )
})

test('browser-shell runtime selection preserves Codex harness model overrides', () => {
  const selection = resolveBrowserShellRuntimeSelection({
    patch: {
      provider: 'codex-bridge',
      model: 'codex-bridge/gpt-5.5',
      credentialSource: 'openai',
      intelligenceLevel: 'xhigh',
      speed: 'fast',
      agentExecutionMode: 'project',
      chatMode: 'plan',
    },
  })

  assert.equal(selection.provider, 'codex-bridge')
  assert.equal(selection.model, 'codex-bridge/gpt-5.5')
  assert.equal(selection.credentialSource, CODEX_BRIDGE_DEFAULT_CREDENTIAL_SOURCE)
  assert.equal(selection.intelligenceLevel, 'xhigh')
  assert.equal(selection.speed, 'fast')
  assert.equal(selection.chatMode, 'plan')
})

test('newtab model selection uses Codex runtime model ids instead of display labels', () => {
  const defaultInferenceProvider = 'anthropic' as PiInferenceProviderId

  assert.equal(
    modelIdForInferenceProvider(defaultInferenceProvider, PI_CODEX_DEFAULT_RUNTIME_MODEL_ID),
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.equal(
    defaultModelOptionForInferenceProvider(defaultInferenceProvider).runtimeModelId,
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.ok(
    modelOptionsForInferenceProvider(defaultInferenceProvider)
      .some((model) => model.runtimeModelId === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID),
  )
  assert.ok(
    modelOptionsForInferenceProvider(defaultInferenceProvider)
      .some((model) => model.runtimeModelId === 'codex-bridge/gpt-5.5'),
  )
})

test('newtab model selection ignores Pi inference-provider defaults', () => {
  const defaultInferenceProvider = 'deepseek' as PiInferenceProviderId
  const deepseekDefaultModel = defaultRuntimeModelForPiInferenceProvider(defaultInferenceProvider)

  assert.match(deepseekDefaultModel, /^deepseek\//)
  assert.equal(
    modelIdForInferenceProvider(defaultInferenceProvider, PI_CODEX_DEFAULT_RUNTIME_MODEL_ID),
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.equal(
    defaultModelOptionForInferenceProvider(defaultInferenceProvider).runtimeModelId,
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.ok(
    modelOptionsForInferenceProvider(defaultInferenceProvider)
      .some((model) => model.runtimeModelId === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID),
  )
  assert.ok(
    modelOptionsForInferenceProvider(defaultInferenceProvider)
      .some((model) => model.runtimeModelId === 'codex-bridge/gpt-5.4'),
  )
})

test('settings preferences snapshot derives chat defaults at the renderer boundary', () => {
  const snapshot = settingsPreferencesSnapshotFromPreferences({
    defaultChatAgent: 'Pi',
    defaultInferenceProvider: 'anthropic',
    piRuntimeModelOverrides: {
      anthropic: [
        {
          modelId: 'claude-test',
          runtimeModelId: 'anthropic/claude-test',
          label: 'Claude Test',
        },
      ],
    },
  })

  assert.equal(snapshot.defaultChatAgent, 'Pi')
  assert.equal(snapshot.defaultInferenceProvider, 'anthropic')
  assert.deepEqual(Object.keys(snapshot.piRuntimeModelOverrides), ['anthropic'])
  assert.deepEqual(snapshot.agentHarnessRuntimeCatalogs, {})
  assert.deepEqual(snapshot.agentHarnessModelCatalogs, {})
  assert.equal(
    settingsPreferencesRuntimeSignature(snapshot),
    JSON.stringify(['anthropic', snapshot.piRuntimeModelOverrides, snapshot.agentHarnessRuntimeCatalogs]),
  )
})

test('browser-shell chat exposes bundled Codex as a default harness', async () => {
  const source = await readFile(runtimeProviderDataPath, 'utf8')

  assert.match(source, /DEFAULT_AGENT_HARNESS_RUNTIME_CATALOGS/)
  assert.match(source, /\[CODEX_BRIDGE_PROVIDER_ID\]: createCodexBridgeModelCatalog\(\)/)
  assert.match(source, /DEFAULT_AGENT_RUNTIME_PROVIDER/)
  assert.match(source, /Pi: DEFAULT_AGENT_RUNTIME_PROVIDER/)
  assert.doesNotMatch(source, /ENABLED_RUNTIME_PROVIDERS/)
  assert.doesNotMatch(source, /VITE_SOL_CODEX_BRIDGE/)
  assert.doesNotMatch(source, /CODEX_BRIDGE_RUNTIME_ENABLED/)
})

test('browser-shell provider options are rendered from the runtime catalog', async () => {
  const source = await readFile(runtimeProvidersPath, 'utf8')

  assert.match(source, /providerOptionsForRuntimeCatalog/)
  assert.match(source, /runtimeModelGroupsForModel\(''\)/)
  assert.doesNotMatch(source, /ENABLED_RUNTIME_PROVIDERS/)
  assert.doesNotMatch(source, /RUNTIME_PROVIDER_CATALOG/)
  assert.doesNotMatch(source, /providerIcon\('pi'\)/)
  assert.doesNotMatch(source, /createElement\(Inspector/)
})

test('browser-shell Codex harness exposes models through its extension catalog', async () => {
  const [runtimeSource, catalogSource] = await Promise.all([
    readFile(runtimeProviderDataPath, 'utf8'),
    readFile(codexModelCatalogPath, 'utf8'),
  ])

  assert.match(runtimeSource, /agentHarnessRuntimeCatalogsFromSettingsPreferences/)
  assert.match(runtimeSource, /modelsFromCatalog\(provider\)/)
  assert.match(runtimeSource, /createCodexBridgeModelCatalog\(\)/)
  assert.match(catalogSource, /createCodexBridgeModelCatalog/)
  assert.doesNotMatch(catalogSource, /label: 'Codex config'/)
  assert.match(catalogSource, /CODEX_BRIDGE_HARNESS_MODELS/)
  assert.match(catalogSource, /codexBridgeRuntimeModelId\('gpt-5\.5'\)/)
  assert.match(catalogSource, /rank: 'Default'/)
  assert.match(catalogSource, /rank: 'Featured'/)
  assert.match(catalogSource, /CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE/)
  assert.doesNotMatch(catalogSource, /getPiRuntimeModelsForProvider/)
  assert.doesNotMatch(catalogSource, /PI_OPENAI_CODEX_PROVIDER_ID/)
  assert.doesNotMatch(catalogSource, /PI_OPENAI_API_PROVIDER_ID/)
  assert.doesNotMatch(catalogSource, /PI_AZURE_OPENAI_PROVIDER_ID/)
  assert.doesNotMatch(runtimeSource, /getPiRuntimeModelsForProvider\(credentialSource\)/)
  assert.doesNotMatch(runtimeSource, /modelsForCodexBridgeCredentialSource/)
  assert.doesNotMatch(runtimeSource, /pi-selected-model/)
})

test('browser-shell chat wires Codex intelligence and speed settings into the composer', async () => {
  const source = await readFile(
    join(import.meta.dirname, '../../src/renderer/features/chat/components/chat-surface.tsx'),
    'utf8',
  )

  assert.match(source, /intelligenceOptionsForRuntimeModel/)
  assert.match(source, /speedOptionsForRuntimeModel/)
  assert.match(source, /clampRuntimeIntelligenceLevelForRuntimeModel/)
  assert.match(source, /clampRuntimeSpeedForRuntimeModel/)
  assert.match(source, /credentialSource: selection\?\.credentialSource/)
  assert.match(source, /intelligence: intelligenceFeature/)
  assert.match(source, /speed: speedFeature/)
  assert.match(source, /contextUsage: false/)
  assert.match(source, /intelligence=\{controller\.intelligence\}/)
  assert.match(source, /speed=\{controller\.speed\}/)
  assert.match(source, /contextUsage=\{controller\.contextUsage\}/)
})

test('browser-shell chat composer keeps Pi implicit and uses the newtab-style left context control', async () => {
  const source = await readFile(
    join(import.meta.dirname, '../../src/renderer/features/chat/components/chat-surface.tsx'),
    'utf8',
  )

  assert.doesNotMatch(source, /providers=\{providersFeature\}/)
  assert.doesNotMatch(source, /PROVIDER_OPTIONS/)
  assert.match(source, /projectContext: projectContextFeature/)
  assert.match(source, /projectContext=\{controller\.projectContext\}/)
  assert.match(source, /ariaLabel: 'Add context'/)
  assert.match(source, /disabled: !capabilities\.attachments/)
  assert.doesNotMatch(source, /disabled: isStreaming \|\| !capabilities\.attachments/)
})

test('chat composer toolbar controls share the same hover surface', async () => {
  const [inputSource, permissionSource, modelSource, providerSource] = await Promise.all([
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/PermissionSelector.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ModelSelector.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ProviderSelector.tsx'),
      'utf8',
    ),
  ])

  assert.match(inputSource, /size-8 rounded-full[\s\S]*hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.match(inputSource, /className="-ml-1 shrink-0"/)
  assert.match(inputSource, /className="-ml-1 min-w-0 shrink-0"/)
  assert.match(permissionSource, /inline-flex h-8[\s\S]*hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.match(permissionSource, /text-\[13px\] leading-\[18px\]/)
  assert.doesNotMatch(permissionSource, /text-\[12px\] leading-\[1\.15\]/)
  assert.match(modelSource, /inline-flex h-8[\s\S]*hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.match(providerSource, /inline-flex h-8[\s\S]*hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.doesNotMatch(providerSource, /border-\[#ECEDED\]/)
  assert.doesNotMatch(providerSource, /bg-neutral-100/)
  assert.match(providerSource, /text-\[13px\] leading-\[18px\]/)
  assert.match(providerSource, /rounded-\[18px\]/)
  assert.doesNotMatch(providerSource, /text-sm/)
})

test('composer runtime picker groups models by harness and keeps runtime chips adjacent', async () => {
  const [
    modelSource,
    inputSource,
    composerTypesSource,
    chatSurfaceSource,
    runtimeSource,
    runtimeDataSource,
    piModelsSource,
    streamingTokensCss,
  ] = await Promise.all([
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ModelSelector.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/composerTypes.ts'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../src/renderer/features/chat/components/chat-surface.tsx'),
      'utf8',
    ),
    readFile(runtimeProvidersPath, 'utf8'),
    readFile(runtimeProviderDataPath, 'utf8'),
    readFile(
      join(import.meta.dirname, '../../src/shared/pi/codex-models.ts'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/styles/streaming-tokens.css'),
      'utf8',
    ),
  ])
  const triggerBlock = modelSource.match(/<button[\s\S]*?aria-haspopup="menu"[\s\S]*?>/)?.[0] ?? ''

  assert.match(composerTypesSource, /export type ChatInputModelGroup/)
  assert.match(composerTypesSource, /export type ChatInputModelSelection/)
  assert.match(composerTypesSource, /export type ChatInputEditorContent/)
  assert.match(modelSource, /function flattenModelGroups/)
  assert.match(modelSource, /function buildGroupedModelMenuRows/)
  assert.match(modelSource, /option\.rank === 'Default'/)
  assert.match(modelSource, /option\.rank === 'Featured'/)
  assert.doesNotMatch(modelSource, /GROUPED_MODEL_MENU_PROMOTED_MODEL_IDS/)
  assert.doesNotMatch(modelSource, /modelIdFromOptionId/)
  assert.doesNotMatch(modelSource, /preferredIds/)
  assert.match(modelSource, /return options\.slice\(0, 2\)/)
  assert.match(modelSource, /const useGroupedHarnessMenu = groupedModelMenuRows\.length > 0/)
  assert.match(modelSource, /modelGroups\.map\(\(group, groupIndex\)/)
  assert.match(modelSource, /group\.label/)
  assert.equal(modelSource.match(/More Models/g)?.length, 1)
  assert.match(modelSource, /row\.kind === 'more'/)
  assert.match(modelSource, /activeGroupedMoreRow/)
  assert.match(modelSource, /getGroupedMoreSubmenuStyle/)
  assert.doesNotMatch(modelSource, /activeGroupedMoreRow\.group\.label/)
  assert.match(modelSource, /showGroupedHarnessesRow/)
  assert.match(modelSource, /settingsLabel/)
  assert.match(modelSource, /groupedModelMenuRows\[highlightedIndex\]/)
  assert.doesNotMatch(modelSource, /const groupEntries = groupedModelEntries\.filter/)
  assert.match(modelSource, /onChange\?\.\(option\.id, \{/)
  assert.match(modelSource, /provider: option\.provider \?\? selection\?\.provider/)
  assert.match(modelSource, /id="model-selector-tooltip"[\s\S]*highlightedOption\.label/)
  assert.match(modelSource, /function isModelSelectorShortcut\(event: KeyboardEvent\)/)
  assert.match(modelSource, /event\.metaKey/)
  assert.match(modelSource, /!event\.altKey/)
  assert.match(modelSource, /event\.code === 'KeyP'/)
  assert.match(modelSource, /setOpen\(true\)/)
  assert.match(modelSource, /const handleMenuNavigationKeyDown = React\.useCallback/)
  assert.match(modelSource, /event\.key === 'ArrowDown'/)
  assert.match(modelSource, /event\.key === 'ArrowUp'/)
  assert.match(modelSource, /event\.key === 'ArrowRight'/)
  assert.match(modelSource, /event\.key === 'ArrowLeft'/)
  assert.match(modelSource, /event\.key === 'Enter'/)
  assert.match(modelSource, /type ActiveGroupedMoreMenu/)
  assert.match(modelSource, /activeGroupedMoreMenu/)
  assert.match(modelSource, /activeGroupedMoreEntryIndex/)
  assert.match(modelSource, /setActiveGroupedMoreMenu/)
  assert.match(modelSource, /openGroupedMoreRow\(groupedRow\)/)
  assert.match(modelSource, /closeGroupedMoreRow\(\)/)
  assert.match(modelSource, /React\.useEffectEvent/)
  assert.match(modelSource, /function focusWithoutScrolling\(element: HTMLElement \| null\)/)
  assert.match(modelSource, /focusWithoutScrolling\(searchInputRef\.current \?\? buttonRef\.current\)/)
  assert.match(modelSource, /focusWithoutScrolling\(buttonRef\.current\)/)
  assert.match(modelSource, /document\.addEventListener\('keydown', handleKeyDown, true\)/)
  assert.match(modelSource, /document\.addEventListener\('keydown', onMenuKeyDown, true\)/)
  assert.match(modelSource, /const MODEL_SELECTOR_SHORTCUT = '⌘P'/)
  assert.match(modelSource, /function ModelSelectorButtonTooltip/)
  assert.match(modelSource, /<ModelSelectorButtonTooltip id=\{tooltipId\}/)
  assert.match(modelSource, /chat-input-runtime-tooltip/)
  assert.doesNotMatch(modelSource, /<Tooltip\s+title="Change agent"\s+shortcut="⌥P"/)
  assert.match(triggerBlock, /rounded-full/)
  assert.match(triggerBlock, /h-8/)
  assert.match(triggerBlock, /leading-\[18px\]/)
  assert.doesNotMatch(triggerBlock, /leading-none/)
  assert.match(triggerBlock, /hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.match(triggerBlock, /aria-label="Select model"/)
  assert.match(triggerBlock, /aria-keyshortcuts=\{MODEL_SELECTOR_SHORTCUT_ARIA\}/)
  assert.doesNotMatch(modelSource, /selectedMoreModel/)
  assert.doesNotMatch(modelSource, /highlightedIndex === row\.index \|\| selectedModel/)
  assert.doesNotMatch(modelSource, /selectedModel \|\| activeMoreModel/)
  assert.match(modelSource, /text-\[13px\] leading-\[18px\]/)
  assert.doesNotMatch(modelSource, /text-\[15px\] leading-5/)
  assert.match(modelSource, /selected-model-label/)
  assert.match(modelSource, /text-neutral-800/)
  assert.match(modelSource, /text-neutral-500/)
  assert.match(modelSource, /text-neutral-400/)

  assert.match(inputSource, /function RuntimeOptionSelector/)
  assert.match(inputSource, /const groupedModelPicker = Boolean\(modelFeature\?\.groups\?\.length\)/)
  assert.match(inputSource, /const modelFeatureValue = modelFeature/)
  assert.match(inputSource, /setModelValue\(modelFeatureValue\)/)
  assert.match(inputSource, /\[hasModelFeature, modelFeatureValue\]/)
  assert.match(inputSource, /const modelSelectionRef = React\.useRef<ChatInputModelSelection \| null>\(null\)/)
  assert.match(inputSource, /modelSelectionRef\.current = nextSelection/)
  assert.match(inputSource, /const modelSelection = explicitSelection \?\? visibleSelection/)
  assert.match(inputSource, /editor\?\.onSendWithContent\?\.\(getCurrentEditorContent\(\)\)/)
  assert.doesNotMatch(inputSource, /onSendWithContent && editorRef\.current/)
  assert.doesNotMatch(inputSource, /onSend\?: \(\) => void/)
  assert.doesNotMatch(inputSource, /onSend\?\.\(/)
  assert.match(inputSource, /groups=\{modelFeature\.groups\}/)
  assert.match(inputSource, /intelligenceFeature && !groupedModelPicker/)
  assert.match(inputSource, /speedFeature && !groupedModelPicker/)
  assert.match(inputSource, /function RuntimeSpeedToggle/)
  assert.match(inputSource, /function isSpeedShortcut\(event: KeyboardEvent\)/)
  assert.match(inputSource, /event\.code === 'KeyF'/)
  assert.match(inputSource, /function nextSpeedToggleValue/)
  assert.match(inputSource, /fastOption = enabledOptions\.find\(\(option\) => option\.id === 'fast'\)/)
  assert.match(inputSource, /standardOption = enabledOptions\.find\(\(option\) => option\.id !== fastOption\?\.id\)/)
  assert.match(inputSource, /aria-label="Fast"/)
  assert.match(inputSource, /aria-pressed=\{fastEnabled\}/)
  assert.match(inputSource, /title=\{undefined\}/)
  assert.match(inputSource, /relative inline-flex h-8/)
  assert.match(inputSource, /fastEnabled \? 'min-w-8' : 'min-w-5 w-5'/)
  assert.match(inputSource, /justify-start/)
  assert.match(inputSource, /p-0/)
  assert.doesNotMatch(inputSource, /fastEnabled && 'px-1\.5'/)
  assert.match(inputSource, /data-visible=\{fastEnabled \? 'true' : 'false'\}/)
  assert.match(inputSource, /chat-input-speed-toggle-label/)
  assert.match(inputSource, /Fast/)
  assert.match(inputSource, /className="chat-input-speed-toggle-icon inline-flex h-8 w-5 shrink-0 items-center justify-center"/)
  assert.match(inputSource, /fill-\[var\(--chat-input-send-bg\)\] text-\[var\(--chat-input-send-bg\)\]/)
  assert.match(inputSource, /fill-transparent text-\[var\(--chat-toolbar-icon\)\] group-hover:text-\[var\(--chat-toolbar-icon-hover\)\]/)
  assert.match(inputSource, /title="Adjust speed \(fast costs 2x\)"/)
  assert.match(inputSource, /shortcut="⌥F"/)
  assert.match(inputSource, /chat-input-speed-toggle-tooltip/)
  assert.match(inputSource, /const toggleSpeed = React\.useCallback/)
  assert.match(inputSource, /nextSpeedToggleValue\(speedValue, speedFeature\.options\)/)
  assert.doesNotMatch(inputSource, /setSpeedFeedbackToken/)
  assert.doesNotMatch(inputSource, /speedFeedbackToken/)
  assert.match(inputSource, /isSpeedShortcut\(event\)[\s\S]*toggleSpeedRef\.current\(\)/)
  assert.match(inputSource, /isSpeedShortcut\(event\)[\s\S]*toggleSpeed\(\)/)
  assert.match(inputSource, /<RuntimeSpeedToggle[\s\S]*value=\{speedValue\}[\s\S]*options=\{speedFeature\.options\}[\s\S]*onToggle=\{toggleSpeed\}/)
  assert.doesNotMatch(inputSource, /title="Select speed"/)
  assert.match(inputSource, /const THINKING_LEVEL_BAR_COUNTS/)
  assert.match(inputSource, /off: 0/)
  assert.match(inputSource, /minimal: 0/)
  assert.match(inputSource, /low: 1/)
  assert.match(inputSource, /medium: 2/)
  assert.match(inputSource, /high: 3/)
  assert.match(inputSource, /xhigh: 4/)
  assert.match(inputSource, /const THINKING_LEVEL_TOTAL_BARS = 4/)
  assert.match(inputSource, /function isThinkingOffValue/)
  assert.match(inputSource, /function ThinkingLevelIndicatorIcon/)
  assert.match(inputSource, /filledBars/)
  assert.doesNotMatch(inputSource, /if \(filledBars === 0\) return null/)
  assert.match(inputSource, /h-4 w-\[22px\]/)
  assert.match(inputSource, /w-\[3px\]/)
  assert.match(inputSource, /5 \+ index \* 3/)
  assert.match(inputSource, /Array\.from\(\{ length: THINKING_LEVEL_TOTAL_BARS \}\)/)
  assert.match(inputSource, /index < filledBars[\s\S]*\? 'bg-\[var\(--chat-input-send-bg\)\] opacity-100'[\s\S]*: 'bg-\[var\(--chat-toolbar-icon\)\] opacity-25'/)
  assert.match(inputSource, /bars=\{thinkingLevelBarCount\(intelligenceValue, intelligenceFeature\.options\)\}/)
  assert.match(inputSource, /title="Adjust thinking level"/)
  assert.match(inputSource, /shortcut="⌥T \/ ⇧⌥T"/)
  assert.match(inputSource, /role="tooltip"/)
  assert.match(inputSource, /chat-input-thinking-level-tooltip/)
  assert.match(inputSource, /absolute bottom-full left-1\/2/)
  assert.match(inputSource, /group-focus-within:opacity-100 group-hover:opacity-100/)
  assert.match(inputSource, /chat-input-thinking-level-tooltip-shortcut/)
  assert.match(inputSource, /aria-describedby=\{cycleInteraction \? tooltipId : undefined\}/)
  assert.doesNotMatch(inputSource, /<Tooltip[\s\S]*title=\{title\}[\s\S]*shortcut=\{shortcut\}/)
  assert.match(inputSource, /function isThinkingLevelShortcut\(event: KeyboardEvent\)/)
  assert.match(inputSource, /event\.code === 'KeyT'/)
  assert.doesNotMatch(inputSource, /isThinkingLevelShortcut[\s\S]*&& !event\.shiftKey[\s\S]*&& \(event\.code === 'KeyT'/)
  assert.match(inputSource, /document\.addEventListener\('keydown', handleKeyDown\)/)
  assert.match(inputSource, /const cycleIntelligenceLevel = React\.useCallback\(\(direction: 1 \| -1 = 1\)/)
  assert.match(inputSource, /fallbackIndex = direction === 1 \? -1 : enabledOptions\.length/)
  assert.match(inputSource, /normalizedIndex \+ direction \+ enabledOptions\.length/)
  assert.match(inputSource, /cycleIntelligenceLevelRef\.current\(event\.shiftKey \? -1 : 1\)/)
  assert.match(inputSource, /cycleIntelligenceLevel\(event\.shiftKey \? -1 : 1\)/)
  assert.match(inputSource, /style=\{cycleInteraction \? \{ backgroundColor: 'transparent' \} : undefined\}/)
  assert.match(inputSource, /hideSelectedLabel = cycleInteraction && indicatorPresentation && isThinkingOffValue/)
  assert.match(inputSource, /showIcon = Boolean\(icon\)/)
  assert.match(inputSource, /showSelectedLabel = !compact && !hideSelectedLabel/)
  assert.match(inputSource, /cycleInteraction\s*\?\s*'h-8 gap-2 rounded-none bg-transparent px-1 text-\[13px\] leading-\[18px\] text-\[var\(--chat-toolbar-icon\)\] hover:bg-transparent hover:text-\[var\(--chat-toolbar-icon-hover\)\] active:bg-transparent focus:bg-transparent focus-visible:bg-transparent dark:hover:bg-transparent dark:active:bg-transparent'/)
  assert.doesNotMatch(inputSource, /cycleInteraction\s*\?\s*'[^']*text-sm/)
  assert.match(inputSource, /function RuntimeCycleLabel/)
  assert.match(inputSource, /chat-input-thinking-level-label-slot/)
  assert.match(inputSource, /chat-input-thinking-level-label-exit/)
  assert.match(inputSource, /chat-input-thinking-level-label-enter/)
  assert.match(inputSource, /<RuntimeCycleLabel[\s\S]*value=\{selected\.id\}[\s\S]*label=\{selected\.label\}/)
  assert.doesNotMatch(inputSource, /const cycleLabelWidth/)
  assert.doesNotMatch(inputSource, /width: `\$\{cycleLabelWidth\}ch`/)
  assert.match(inputSource, /presentation="indicator"/)
  assert.match(inputSource, /interaction="cycle"/)
  assert.match(inputSource, /text-\[var\(--chat-toolbar-icon\)\]/)
  assert.doesNotMatch(inputSource, /text-\[#/)
  assert.match(streamingTokensCss, /@keyframes chat-input-thinking-level-label-enter/)
  assert.match(streamingTokensCss, /@keyframes chat-input-thinking-level-label-exit/)
  assert.match(streamingTokensCss, /@keyframes chat-input-speed-toggle-icon/)
  assert.match(streamingTokensCss, /\.chat-input-speed-toggle-icon/)
  assert.match(streamingTokensCss, /\.chat-input-speed-toggle-label/)
  assert.match(streamingTokensCss, /\.chat-input-speed-toggle-label\[data-visible="true"\]/)
  assert.match(streamingTokensCss, /animation: chat-input-speed-toggle-icon 160ms cubic-bezier\(0\.2, 0\.8, 0\.2, 1\) both/)
  assert.match(streamingTokensCss, /max-width 180ms cubic-bezier\(0\.2, 0\.8, 0\.2, 1\)/)
  assert.match(streamingTokensCss, /margin-left: 2px/)
  assert.match(streamingTokensCss, /max-width: 32px/)
  assert.match(streamingTokensCss, /opacity: 1/)
  assert.match(streamingTokensCss, /rotateX\(34deg\) translateY\(-85%\)/)
  assert.match(streamingTokensCss, /rotateX\(-34deg\) translateY\(85%\)/)
  assert.match(streamingTokensCss, /animation: chat-input-thinking-level-label-enter 185ms cubic-bezier\(0\.2, 0\.8, 0\.2, 1\) both/)
  assert.match(streamingTokensCss, /animation: chat-input-thinking-level-label-exit 185ms cubic-bezier\(0\.4, 0, 0\.2, 1\) both/)
  assert.match(streamingTokensCss, /prefers-reduced-motion: reduce[\s\S]*chat-input-speed-toggle-icon,[\s\S]*chat-input-thinking-level-label-enter,[\s\S]*chat-input-thinking-level-label-exit[\s\S]*animation: none/)
  assert.match(streamingTokensCss, /prefers-reduced-motion: reduce[\s\S]*chat-input-speed-toggle-label[\s\S]*transition: none/)

  assert.match(chatSurfaceSource, /modelGroupsForRuntimeModel\(runtime\.model, runtime\.provider\)/)
  assert.match(chatSurfaceSource, /groups: modelGroups/)
  assert.match(chatSurfaceSource, /settingsLabel: 'Harnesses'/)
  assert.match(chatSurfaceSource, /provider: nextProvider/)
  assert.match(runtimeSource, /export function modelGroupsForRuntimeModel\([\s\S]*provider\?: BrowserShellRuntimeProvider/)
  assert.match(runtimeSource, /runtimeModelGroupsForModel\(model, provider\)/)
  assert.match(runtimeDataSource, /visibleRuntimeCatalogEntries\(\)/)
  assert.match(runtimeDataSource, /options: modelsForProvider\(catalog\.provider\)/)
  assert.match(runtimeDataSource, /label: catalog\.label/)
  assert.doesNotMatch(runtimeDataSource, /CODEX_BRIDGE_CREDENTIAL_SOURCES\.map/)
  assert.doesNotMatch(runtimeDataSource, /getPiInferenceProviderDefinition\(credentialSource\)/)
  assert.match(runtimeDataSource, /label: 'Internal runtime'/)
  assert.match(runtimeDataSource, /shortLabel: 'Runtime'/)
  assert.match(runtimeDataSource, /createCodexBridgeModelCatalog\(\)/)
  assert.doesNotMatch(runtimeDataSource, /label: provider === 'pi'/)
  assert.doesNotMatch(runtimeDataSource, /label: 'Inference Provider'/)
  assert.doesNotMatch(runtimeDataSource, /label: 'Pi'/)
  assert.match(piModelsSource, /return `Supports \$\{capabilities\.join\(', '\)\}\.`/)
  assert.doesNotMatch(piModelsSource, /Pi-managed/)
})

test('composer places add-context before runtime controls on the left', async () => {
  const [inputSource, indicatorSource] = await Promise.all([
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/components/ContextUsageIndicator.tsx'),
      'utf8',
    ),
  ])

  const runtimeControlsDefinitionIndex = inputSource.indexOf('const runtimeControls = (')
  const modelSelectorIndex = inputSource.indexOf('<ModelSelector', runtimeControlsDefinitionIndex)
  const contextUsageIndex = inputSource.indexOf('<ContextUsageIndicatorMini', runtimeControlsDefinitionIndex)
  const leftControlsIndex = inputSource.indexOf('<div className="flex min-w-0 items-center gap-2">')
  const addContextPickerIndex = inputSource.indexOf('projectContextFeature?.picker', leftControlsIndex)
  const runtimeControlsUseIndex = inputSource.indexOf('{runtimeControls}', leftControlsIndex)
  const rightControlsIndex = inputSource.indexOf('<div className="flex shrink-0 items-center justify-end gap-1">')
  const rightControlsBlock = inputSource.match(
    /<div className="flex shrink-0 items-center justify-end gap-1">[\s\S]*?<\/div>\n\s*<\/div>/,
  )?.[0] ?? ''

  assert.ok(runtimeControlsDefinitionIndex >= 0)
  assert.ok(modelSelectorIndex > runtimeControlsDefinitionIndex)
  assert.ok(contextUsageIndex > modelSelectorIndex)
  assert.ok(addContextPickerIndex > leftControlsIndex)
  assert.ok(runtimeControlsUseIndex > addContextPickerIndex)
  assert.ok(rightControlsIndex > addContextPickerIndex)
  assert.doesNotMatch(rightControlsBlock, /ModelSelector/)
  assert.doesNotMatch(rightControlsBlock, /RuntimeOptionSelector/)
  assert.doesNotMatch(rightControlsBlock, /ContextUsageIndicatorMini/)
  assert.doesNotMatch(rightControlsBlock, /ProviderSelector/)
  assert.match(indicatorSource, /<circle/)
  assert.match(indicatorSource, /Context window:/)
  assert.match(indicatorSource, /Sol automatically compacts its context/)
})

test('browser-shell chat composer exposes modes instead of runtime providers', async () => {
  const [runtimeSource, chatSurfaceSource, inputSource, planToggleSource, tooltipSource] = await Promise.all([
    readFile(runtimeProvidersPath, 'utf8'),
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/chat/components/chat-surface.tsx',
      ),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/PlanModeToggle.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/ui/src/tooltip.tsx'),
      'utf8',
    ),
  ])

  assert.match(runtimeSource, /import \{ Infinity as InfinityIcon, ListTodo \} from 'lucide-react'/)
  assert.match(runtimeSource, /export function chatModeOptionsForProvider\(provider: BrowserShellRuntimeProvider\)/)
  assert.match(runtimeSource, /id: 'agent' satisfies BrowserShellChatMode/)
  assert.match(runtimeSource, /label: 'Agent'/)
  assert.match(runtimeSource, /icon: createElement\(InfinityIcon, \{ className: 'size-3\.5' \}\)/)
  assert.match(runtimeSource, /id: 'plan' satisfies BrowserShellChatMode/)
  assert.match(runtimeSource, /label: 'Plan'/)
  assert.match(runtimeSource, /icon: createElement\(ListTodo, \{ className: 'size-3\.5' \}\)/)
  assert.match(runtimeSource, /export function isPlanModeProvider\(provider: BrowserShellRuntimeProvider\)/)
  assert.match(runtimeSource, /runtimeCatalogForProvider\(provider\)\?\.chatModes\?\.includes\('plan'\) === true/)
  assert.doesNotMatch(runtimeSource, /provider === 'pi' \|\| provider === CODEX_BRIDGE_PROVIDER_ID/)
  assert.doesNotMatch(runtimeSource, /provider === 'codex' \|\| provider === 'pi'/)
  assert.match(runtimeSource, /disabled: !isPlanModeProvider\(provider\)/)
  assert.match(chatSurfaceSource, /chatModeOptionsForProvider\(runtime\.provider\)/)
  assert.match(chatSurfaceSource, /modelsForRuntimeModel\(runtime\.model\)/)
  assert.match(chatSurfaceSource, /presentation: 'plan-toggle' as const/)
  assert.doesNotMatch(chatSurfaceSource, /options: PROVIDER_OPTIONS/)
  assert.match(inputSource, /providerPresentation === 'plan-toggle'/)
  assert.match(inputSource, /handlePlanModeToggle/)
  assert.match(inputSource, /showPlanPrompt/)
  assert.match(inputSource, /\\bplan\\b/i)
  assert.match(inputSource, /Tip:/)
  assert.match(inputSource, /to use Plan Mode/)
  assert.match(inputSource, /handlePlanPromptToggle/)
  assert.match(inputSource, /event\.key === 'Tab' && event\.shiftKey/)
  assert.match(inputSource, /providerPresentation !== 'plan-toggle' \|\| showPlanToggle/)
  assert.match(planToggleSource, /title="Create a plan"/)
  assert.match(planToggleSource, /shortcut="Shift \+ Tab"/)
  assert.match(planToggleSource, /shortcutDescription="to toggle"/)
  assert.match(planToggleSource, /bg-transparent/)
  assert.match(planToggleSource, /hover:bg-\[var\(--chat-surface-muted\)\]/)
  assert.match(planToggleSource, /<X\b/)
  assert.match(tooltipSource, /shortcutDescription\?: string/)
})

test('newtab composer exposes chat modes and forwards mode on start-chat', async () => {
  const newtabSource = await readFile(
    join(
      import.meta.dirname,
      '../../src/renderer/internal-pages/newtab/NewTab.tsx',
    ),
    'utf8',
  )
  const controlSource = await readFile(
    join(
      import.meta.dirname,
      '../../src/renderer/internal-pages/newtab/helpers/control-options.ts',
    ),
    'utf8',
  )

  assert.doesNotMatch(controlSource, /MODE_OPTIONS/)
  assert.match(controlSource, /export type ModeOption = 'Agent' \| 'Plan'/)
  assert.match(controlSource, /export function chatModeForLabel\(label: ModeOption\): BrowserShellChatMode/)
  assert.match(controlSource, /export function isPlanModeAvailableForAgent\(agent: DefaultChatAgent\): boolean/)
  assert.match(controlSource, /provider === CODEX_BRIDGE_PROVIDER_ID/)
  assert.doesNotMatch(controlSource, /provider === 'codex' \|\| provider === 'pi'/)
  assert.match(newtabSource, /togglePlanMode/)
  assert.match(newtabSource, /event\.key === 'Tab' && event\.shiftKey/)
  assert.match(newtabSource, /<PlanModeToggle/)
  assert.doesNotMatch(newtabSource, /activeMenu === 'mode'/)
  assert.doesNotMatch(newtabSource, /renderModeOptionIcon/)
  assert.doesNotMatch(newtabSource, /isOptionDisabled=\{\(option\) => option === 'Plan'/)
  assert.match(newtabSource, /chatMode: chatModeForLabel\(effectiveModeLabel\)/)
})


test('browser-shell keeps Pi catalog internal while Codex remains visible', async () => {
  const source = await readFile(runtimeProviderDataPath, 'utf8')

  assert.match(source, /defaultModel: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID/)
  assert.match(source, /models: getPiRuntimeModelsForProvider\(PI_DEFAULT_INFERENCE_PROVIDER_ID\)\.map/)
  assert.match(source, /catalog\.provider !== PI_RUNTIME_PROVIDER_ID/)
  assert.match(source, /\[CODEX_BRIDGE_PROVIDER_ID\]: createCodexBridgeModelCatalog\(\)/)
  assert.match(source, /modelsForPiInferenceProvider/)
  assert.match(source, /modelsForRuntimeModel/)
})

test('browser-shell chat preserves settings inference provider only for auth/model catalogs', async () => {
  const [hostSource, settingsStoreSource] = await Promise.all([
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/chat/host/browser-shell-chat-host.tsx',
      ),
      'utf8',
    ),
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/settings/state/settings-preferences-store.ts',
      ),
      'utf8',
    ),
  ])

  assert.match(hostSource, /useSettingsPreferencesSnapshot\(\)\.defaultInferenceProvider/)
  assert.match(hostSource, /resolveBrowserShellRuntimeSelection\(\{ patch, defaultInferenceProvider \}\)/)
  assert.match(hostSource, /defaultInferenceProvider: PiInferenceProviderId/)
  assert.doesNotMatch(hostSource, /function useDefaultInferenceProvider/)
  assert.doesNotMatch(hostSource, /getSettingsPreferences\(\)/)
  assert.doesNotMatch(hostSource, /onSettingsPreferencesUpdated/)
  assert.match(settingsStoreSource, /React\.useSyncExternalStore/)
  assert.match(settingsStoreSource, /getSettingsPreferences\(\)/)
  assert.match(settingsStoreSource, /onSettingsPreferencesUpdated/)
  assert.match(settingsStoreSource, /parsePiInferenceProviderId\(normalized\.defaultInferenceProvider\)/)
  assert.match(settingsStoreSource, /applyRuntimeProviderModelsFromSettingsPreferences\(preferences\)/)
  assert.match(settingsStoreSource, /agentHarnessRuntimeCatalogs/)
  assert.match(settingsStoreSource, /agentHarnessModelCatalogs/)
})

test('fresh chat start composer uses the Codex default project runtime', async () => {
  const [bridgeSource, internalChatSource] = await Promise.all([
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/tabs/hooks/chat-command-bridge.ts',
      ),
      'utf8',
    ),
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/internal-pages/chat/main.tsx',
      ),
      'utf8',
    ),
  ])

  assert.match(bridgeSource, /function buildStartRuntimeSelection\(\)/)
  assert.match(bridgeSource, /settingsPreferencesStore\.getSnapshot\(\)\.defaultInferenceProvider/)
  assert.match(bridgeSource, /resolveDefaultProjectBrowserShellRuntimeSelection\(/)
  assert.match(internalChatSource, /resolveDefaultProjectBrowserShellRuntimeSelection\(newtabGlobalSnapshot\.defaultInferenceProvider\)/)
  assert.doesNotMatch(internalChatSource, /function defaultRuntimeForInferenceProvider/)
})

test('composer content carries visible model selection through generated siblings', async () => {
  const [inputSource, generatedInputSource, composerTypesSource] = await Promise.all([
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.tsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/ChatInput.jsx'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../../packages/chat-ui/src/composer/composerTypes.ts'),
      'utf8',
    ),
  ])

  assert.match(composerTypesSource, /export type ChatInputEditorContent = \{[\s\S]*modelSelection\?: ChatInputModelSelection/)
  assert.match(composerTypesSource, /onSendWithContent\?: \(content: ChatInputEditorContent\) => void/)
  assert.match(inputSource, /const modelSelectionRef = React\.useRef<ChatInputModelSelection \| null>\(null\)/)
  assert.match(inputSource, /modelSelectionRef\.current = nextSelection/)
  assert.match(inputSource, /\.\.\.\(modelSelection \? \{ modelSelection \} : \{\}\)/)
  assert.match(inputSource, /editor\?\.onSendWithContent\?\.\(getCurrentEditorContent\(\)\)/)
  assert.doesNotMatch(inputSource, /onSendWithContent && editorRef\.current/)
  assert.doesNotMatch(inputSource, /onSend\?: \(\) => void/)
  assert.doesNotMatch(inputSource, /onSend\?\.\(/)
  assert.match(generatedInputSource, /const modelSelectionRef = React\.useRef\(null\)/)
  assert.match(generatedInputSource, /modelSelectionRef\.current = nextSelection/)
  assert.match(generatedInputSource, /\.\.\.\(modelSelection \? \{ modelSelection \} : \{\}\)/)
  assert.doesNotMatch(generatedInputSource, /onSendWithContent && editorRef\.current/)
  assert.doesNotMatch(generatedInputSource, /onSend\?\.\(/)
})

test('extension newtab derives its model menu from the Codex runtime catalog', async () => {
  const [source, snapshotBridgeSource] = await Promise.all([
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/internal-pages/newtab/NewTab.tsx',
      ),
      'utf8',
    ),
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/tabs/hooks/use-newtab-snapshot-bridge.ts',
      ),
      'utf8',
    ),
  ])

  assert.match(snapshotBridgeSource, /useSettingsPreferencesSnapshot/)
  assert.doesNotMatch(snapshotBridgeSource, /function useDefaultInferenceProvider/)
  assert.doesNotMatch(snapshotBridgeSource, /function useDefaultChatAgent/)
  assert.match(source, /const defaultInferenceProvider = global\.defaultInferenceProvider/)
  assert.match(source, /readNewtabModelCatalog\([\s\S]*defaultInferenceProvider,[\s\S]*global\.piRuntimeModelOverrides,[\s\S]*global\.agentHarnessRuntimeCatalogs,[\s\S]*global\.agentHarnessModelCatalogs/)
  assert.match(snapshotBridgeSource, /agentHarnessRuntimeCatalogs: settingsPreferences\.agentHarnessRuntimeCatalogs/)
  assert.match(source, /defaultModelOptionForInferenceProvider\(provider/)
  assert.match(source, /modelOptionsForInferenceProvider\(provider/)
  assert.match(source, /primaryModelOptionsForInferenceProvider\(provider\)/)
  assert.match(source, /otherModelOptionsForInferenceProvider\(provider\)/)
  assert.match(source, /fastModelOptionsForInferenceProvider\(provider\)/)
  assert.match(source, /selectedRuntimeModelId/)
  assert.match(source, /modelIdForInferenceProvider\(defaultInferenceProvider, selectedRuntimeModelId\)/)
  assert.match(source, /modelOptionForRuntimeModelId\(defaultInferenceProvider, runtimeModelId\)/)
  assert.match(source, /primaryModelOptions=\{primaryModelOptions\}/)
  assert.match(
    await readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/internal-pages/newtab/helpers/control-options.ts',
      ),
      'utf8',
    ),
    /modelsForProvider\(NEWTAB_RUNTIME_PROVIDER\)/,
  )
  assert.doesNotMatch(source, /modelOptions\.includes\(modelLabel\)/)
  assert.doesNotMatch(source, /modelIdForLabel/)
  assert.doesNotMatch(source, /modelsForProvider\('pi'\)/)
})
