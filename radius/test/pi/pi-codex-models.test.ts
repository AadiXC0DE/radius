import assert from 'node:assert/strict'
import test from 'node:test'

import { getModels } from '@earendil-works/pi-ai'

import {
  defaultRuntimeModelForPiInferenceProvider,
  displayLabelForPiModel,
  getPiRuntimeModelsForProvider,
  isPiCodexRuntimeModel,
  parsePiRuntimeModel,
  setPiRuntimeModelOverridesByProvider,
  PI_AZURE_OPENAI_CONFIGURE_RUNTIME_MODEL_ID,
  PI_ANTHROPIC_DEFAULT_MODEL_ID,
  PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID,
  PI_CODEX_DEFAULT_MODEL_ID,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  PI_CODEX_MODELS,
  PI_GITHUB_COPILOT_CALLABLE_MODEL_IDS,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  parsePiRuntimeModelForDefaultProvider,
  runtimeModelForDefaultPiInferenceProvider,
  shouldShowPiIntelligenceControl,
  speedOptionsForPiRuntimeModel,
  supportsPiPrioritySpeedForRuntimeModel,
} from '../../src/shared/pi/codex-models.ts'
import { PI_INFERENCE_PROVIDERS } from '../../src/shared/pi/inference-providers.ts'
import {
  labelForPiCodexIntelligenceLevel,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
} from '../../src/shared/pi/codex-runtime-settings.ts'

test('Radius ChatGPT Codex dropdown includes Pi models and Radius preview models', () => {
  const piModels = getModels('openai-codex')
  const piModelIds = new Set(piModels.map((model) => model.id))
  const radiusCodexModels = PI_CODEX_MODELS.filter((model) => (
    model.runtimeModelId.startsWith(`${PI_OPENAI_CODEX_PROVIDER_ID}/`)
  ))
  const radiusModelIds = new Set(radiusCodexModels.map((model) => model.modelId))

  assert.deepEqual(
    [...piModelIds].filter((modelId) => !radiusModelIds.has(modelId)),
    [],
  )
  assert.deepEqual(
    radiusCodexModels
      .filter((model) => !piModelIds.has(model.modelId))
      .map((model) => model.modelId),
    ['gpt-5.6-radius', 'gpt-5.6-luna', 'gpt-5.6-terra'],
  )
  for (const option of radiusCodexModels.filter((model) => piModelIds.has(model.modelId))) {
    const piModel = piModels.find((model) => model.id === option.modelId)
    assert.ok(piModel, `expected Pi model ${option.modelId}`)
    assert.equal(option.label, displayLabelForPiModel(piModel))
    assert.equal(option.thinking, Boolean(piModel.reasoning))
    assert.equal(option.supportsImages, piModel.input?.includes('image') ?? false)
  }
})

test('Pi model display labels remove misleading latest suffixes', () => {
  assert.equal(
    displayLabelForPiModel({ id: 'claude-opus-4-5', name: 'Claude Opus 4.5 (latest)' }),
    'Claude Opus 4.5',
  )
  assert.equal(
    displayLabelForPiModel({ id: 'gpt-5.5', name: 'GPT-5.5 (OpenAI API)' }),
    'GPT-5.5 (OpenAI API)',
  )
  assert.equal(
    displayLabelForPiModel({ id: 'claude-opus-4-8' }),
    'claude-opus-4-8',
  )
})

test('ChatGPT Codex default and legacy model parsing resolve to Pi default', () => {
  assert.equal(PI_CODEX_DEFAULT_MODEL_ID, 'gpt-5.5')
  assert.equal(PI_CODEX_DEFAULT_RUNTIME_MODEL_ID, 'openai-codex/gpt-5.5')
  assert.deepEqual(parsePiRuntimeModel('pi-selected-model'), {
    provider: PI_OPENAI_CODEX_PROVIDER_ID,
    modelId: 'gpt-5.5',
    runtimeModelId: 'openai-codex/gpt-5.5',
  })
  assert.deepEqual(parsePiRuntimeModel('gpt-5.4-mini'), {
    provider: PI_OPENAI_CODEX_PROVIDER_ID,
    modelId: 'gpt-5.4-mini',
    runtimeModelId: 'openai-codex/gpt-5.4-mini',
  })
  assert.equal(isPiCodexRuntimeModel('openai-codex/gpt-5.5'), true)
  assert.equal(isPiCodexRuntimeModel('gpt-5.4-mini'), false)
  assert.equal(isPiCodexRuntimeModel('pi-selected-model'), false)
  assert.equal(isPiCodexRuntimeModel('openai-codex/not-a-real-model'), false)
  assert.deepEqual(parsePiRuntimeModel('not-a-provider/gpt-5.4-mini'), {
    provider: PI_OPENAI_CODEX_PROVIDER_ID,
    modelId: 'gpt-5.5',
    runtimeModelId: 'openai-codex/gpt-5.5',
  })
})

test('OpenAI API runtime models parse through the built-in pi provider id', () => {
  assert.ok(getModels('openai').some((model) => model.id === 'gpt-4o'))
  assert.ok(PI_CODEX_MODELS.some((model) => model.runtimeModelId === 'openai/gpt-4o'))
  assert.deepEqual(parsePiRuntimeModel('openai/gpt-4o'), {
    provider: PI_OPENAI_API_PROVIDER_ID,
    modelId: 'gpt-4o',
    runtimeModelId: 'openai/gpt-4o',
  })
  assert.equal(isPiCodexRuntimeModel('openai/gpt-4o'), true)
  assert.deepEqual(parsePiRuntimeModel('openai/gpt-5.4-mini'), {
    provider: PI_OPENAI_API_PROVIDER_ID,
    modelId: 'gpt-5.4-mini',
    runtimeModelId: 'openai/gpt-5.4-mini',
  })
  assert.deepEqual(parsePiRuntimeModel('azure-openai/gpt-5.5'), {
    provider: PI_OPENAI_CODEX_PROVIDER_ID,
    modelId: 'gpt-5.5',
    runtimeModelId: 'openai-codex/gpt-5.5',
  })
})

test('Pi runtime model helpers expose provider-specific model catalogs', () => {
  const piOpenAiModels = getModels('openai')
  const radiusOpenAiModels = getPiRuntimeModelsForProvider(PI_OPENAI_API_PROVIDER_ID)
  const anthropicModels = getPiRuntimeModelsForProvider('anthropic')
  const anthropicDefault = defaultRuntimeModelForPiInferenceProvider('anthropic')

  assert.equal(radiusOpenAiModels.length, piOpenAiModels.length)
  assert.ok(radiusOpenAiModels.some((model) => model.runtimeModelId === 'openai/gpt-5.5'))
  assert.ok(radiusOpenAiModels.some((model) => model.runtimeModelId === 'openai/o4-mini'))
  assert.ok(anthropicModels.some((model) => model.runtimeModelId === 'anthropic/claude-opus-4-8'))
  assert.ok(anthropicModels.some((model) => model.label === 'Claude Opus 4.5'))
  assert.equal(anthropicModels.some((model) => model.label.includes('(latest)')), false)
  assert.equal(PI_ANTHROPIC_DEFAULT_MODEL_ID, 'claude-opus-4-8')
  assert.equal(PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID, 'anthropic/claude-opus-4-8')
  assert.deepEqual(parsePiRuntimeModel('anthropic/claude-opus-4-8'), {
    provider: 'anthropic',
    modelId: 'claude-opus-4-8',
    runtimeModelId: 'anthropic/claude-opus-4-8',
  })
  assert.ok(anthropicModels.some((model) => model.label.includes('Claude')))
  assert.equal(anthropicDefault, PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID)
  assert.equal(
    defaultRuntimeModelForPiInferenceProvider(PI_OPENAI_API_PROVIDER_ID),
    'openai/gpt-5.5',
  )
  assert.equal(
    defaultRuntimeModelForPiInferenceProvider(PI_AZURE_OPENAI_PROVIDER_ID),
    PI_AZURE_OPENAI_CONFIGURE_RUNTIME_MODEL_ID,
  )
  assert.deepEqual(getPiRuntimeModelsForProvider(PI_AZURE_OPENAI_PROVIDER_ID).map((model) => ({
    runtimeModelId: model.runtimeModelId,
    disabled: model.disabled,
  })), [
    {
      runtimeModelId: PI_AZURE_OPENAI_CONFIGURE_RUNTIME_MODEL_ID,
      disabled: true,
    },
  ])
  assert.equal(shouldShowPiIntelligenceControl(PI_AZURE_OPENAI_CONFIGURE_RUNTIME_MODEL_ID), false)
})

test('Azure OpenAI runtime models can be overridden by configured deployment names', (t) => {
  t.after(() => setPiRuntimeModelOverridesByProvider({}))

  setPiRuntimeModelOverridesByProvider({
    [PI_AZURE_OPENAI_PROVIDER_ID]: [
      {
        modelId: 'radius-gpt-55',
        runtimeModelId: 'azure-openai-responses/radius-gpt-55',
        label: 'radius-gpt-55',
        description: 'Azure OpenAI deployment configured in Pi models.json.',
        thinking: false,
        supportsImages: false,
      },
    ],
  })

  assert.deepEqual(
    getPiRuntimeModelsForProvider(PI_AZURE_OPENAI_PROVIDER_ID).map((model) => model.runtimeModelId),
    ['azure-openai-responses/radius-gpt-55'],
  )
  assert.equal(defaultRuntimeModelForPiInferenceProvider(PI_AZURE_OPENAI_PROVIDER_ID), 'azure-openai-responses/radius-gpt-55')
  assert.equal(
    runtimeModelForDefaultPiInferenceProvider('azure-openai-responses/gpt-5.5', PI_AZURE_OPENAI_PROVIDER_ID),
    'azure-openai-responses/radius-gpt-55',
  )
  assert.deepEqual(parsePiRuntimeModel('azure-openai-responses/radius-gpt-55'), {
    provider: PI_AZURE_OPENAI_PROVIDER_ID,
    modelId: 'radius-gpt-55',
    runtimeModelId: 'azure-openai-responses/radius-gpt-55',
  })
})

test('default Pi inference provider normalizes stale conversation models', () => {
  const googleDefault = defaultRuntimeModelForPiInferenceProvider('google')

  assert.equal(
    runtimeModelForDefaultPiInferenceProvider('anthropic/claude-opus-4-8', 'google'),
    googleDefault,
  )
  assert.equal(
    runtimeModelForDefaultPiInferenceProvider(googleDefault, 'google'),
    googleDefault,
  )
  assert.equal(
    runtimeModelForDefaultPiInferenceProvider(null, 'anthropic'),
    PI_ANTHROPIC_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.deepEqual(
    parsePiRuntimeModelForDefaultProvider('openai-codex/gpt-5.5', PI_OPENAI_API_PROVIDER_ID),
    parsePiRuntimeModel(defaultRuntimeModelForPiInferenceProvider(PI_OPENAI_API_PROVIDER_ID)),
  )
  assert.equal(
    parsePiRuntimeModelForDefaultProvider(undefined, PI_OPENAI_API_PROVIDER_ID).provider,
    PI_OPENAI_API_PROVIDER_ID,
  )
})

test('GitHub Copilot runtime models only expose models callable by the pinned Pi transport', () => {
  const copilotModels = getPiRuntimeModelsForProvider('github-copilot')
  const copilotModelIds = copilotModels.map((model) => model.modelId)

  assert.deepEqual(copilotModelIds, [...PI_GITHUB_COPILOT_CALLABLE_MODEL_IDS])
  assert.equal(defaultRuntimeModelForPiInferenceProvider('github-copilot'), 'github-copilot/gpt-5-mini')
  assert.ok(copilotModels.some((model) => model.runtimeModelId === 'github-copilot/gpt-5-mini'))
  assert.equal(copilotModels.some((model) => model.modelId === 'grok-code-fast-1'), false)
  assert.equal(copilotModels.some((model) => model.modelId === 'gpt-5.5'), false)
  assert.equal(copilotModels.some((model) => model.modelId === 'claude-opus-4.8'), false)
})

test('Pi inference providers are displayed in product-priority order', () => {
  const providerIds = PI_INFERENCE_PROVIDERS.map((provider) => provider.id)

  assert.deepEqual(
    providerIds.slice(0, 9),
    [
      PI_OPENAI_CODEX_PROVIDER_ID,
      'anthropic',
      'github-copilot',
      PI_OPENAI_API_PROVIDER_ID,
      'google',
      'deepseek',
      'mistral',
      'xai',
      'openrouter',
    ],
  )
  assert.deepEqual(
    providerIds.slice(9, 15),
    [
      PI_AZURE_OPENAI_PROVIDER_ID,
      'amazon-bedrock',
      'google-vertex',
      'vercel-ai-gateway',
      'cloudflare-ai-gateway',
      'cloudflare-workers-ai',
    ],
  )
  assert.deepEqual(
    providerIds.slice(15),
    [
      'kimi-coding',
      'moonshotai',
      'minimax',
      'zai',
    ],
  )
  assert.equal(new Set(providerIds).size, providerIds.length)
})

test('Pi Codex runtime settings mirror the Codex app controls', () => {
  assert.deepEqual(
    PI_CODEX_INTELLIGENCE_OPTIONS.map((option) => [option.id, option.label]),
    [
      ['off', 'Off'],
      ['minimal', 'Minimal'],
      ['low', 'Low'],
      ['medium', 'Medium'],
      ['high', 'High'],
      ['xhigh', 'Extra High'],
    ],
  )
  assert.deepEqual(
    PI_CODEX_SPEED_OPTIONS.map((option) => [option.id, option.label, option.description]),
    [
      ['standard', 'Standard', 'Default speed, normal usage'],
      ['fast', 'Fast', '1.5x speed, increased usage'],
    ],
  )
  assert.equal(PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL, 'xhigh')
  assert.equal(PI_CODEX_DEFAULT_SPEED, 'standard')
  assert.equal(parsePiCodexIntelligenceLevel('off'), 'off')
  assert.equal(parsePiCodexIntelligenceLevel('minimal'), 'minimal')
  assert.equal(parsePiCodexIntelligenceLevel('low'), 'low')
  assert.equal(parsePiCodexIntelligenceLevel('max'), 'max')
  assert.equal(parsePiCodexIntelligenceLevel('ultra'), 'ultra')
  assert.equal(parsePiCodexIntelligenceLevel('bogus'), 'xhigh')
  assert.equal(parsePiCodexSpeed('fast'), 'fast')
  assert.equal(parsePiCodexSpeed('bogus'), 'standard')
  assert.equal(labelForPiCodexIntelligenceLevel('xhigh'), 'Extra High')
  assert.equal(labelForPiCodexIntelligenceLevel('max'), 'Max')
  assert.equal(labelForPiCodexIntelligenceLevel('ultra'), 'Ultra')
})

test('Pi fast mode is exposed only for OpenAI-backed response providers', () => {
  const providersWithFastModels = PI_INFERENCE_PROVIDERS
    .filter((provider) => (
      getPiRuntimeModelsForProvider(provider.id)
        .some((model) => model.supportsPrioritySpeed === true)
    ))
    .map((provider) => provider.id)

  assert.deepEqual(providersWithFastModels, [
    PI_OPENAI_CODEX_PROVIDER_ID,
    PI_OPENAI_API_PROVIDER_ID,
  ])

  for (const provider of PI_INFERENCE_PROVIDERS) {
    for (const model of getPiRuntimeModelsForProvider(provider.id)) {
      const exposesFastSpeedOption = speedOptionsForPiRuntimeModel(model.runtimeModelId)
        .some((option) => option.id === 'fast')
      assert.equal(
        exposesFastSpeedOption,
        model.supportsPrioritySpeed === true,
        `${model.runtimeModelId} fast speed option should match supportsPrioritySpeed`,
      )
    }
  }

  assert.equal(supportsPiPrioritySpeedForRuntimeModel('deepseek/deepseek-v4-pro'), false)
})
