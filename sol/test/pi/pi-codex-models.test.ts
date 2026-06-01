import assert from 'node:assert/strict'
import test from 'node:test'

import { getModels } from '@earendil-works/pi-ai'

import {
  isPiCodexRuntimeModel,
  parsePiRuntimeModel,
  PI_CODEX_DEFAULT_MODEL_ID,
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  PI_CODEX_MODELS,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
} from '../../src/shared/pi/codex-models.ts'
import {
  labelForPiCodexIntelligenceLevel,
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
} from '../../src/shared/pi/codex-runtime-settings.ts'

test('Sol ChatGPT Codex dropdown mirrors Pi openai-codex models', () => {
  const piModels = getModels('openai-codex')
  const piModelIds = new Set(piModels.map((model) => model.id))
  const solCodexModels = PI_CODEX_MODELS.filter((model) => (
    model.runtimeModelId.startsWith(`${PI_OPENAI_CODEX_PROVIDER_ID}/`)
  ))
  const solModelIds = new Set(solCodexModels.map((model) => model.modelId))

  assert.equal(solCodexModels.length, piModels.length)
  assert.deepEqual(solModelIds, piModelIds)
  for (const option of solCodexModels) {
    const piModel = piModels.find((model) => model.id === option.modelId)
    assert.ok(piModel, `expected Pi model ${option.modelId}`)
    assert.equal(option.label, piModel.name)
    assert.equal(option.thinking, Boolean(piModel.reasoning))
    assert.equal(option.supportsImages, piModel.input?.includes('image') ?? false)
  }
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
    provider: PI_OPENAI_CODEX_PROVIDER_ID,
    modelId: 'gpt-5.5',
    runtimeModelId: 'openai-codex/gpt-5.5',
  })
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
  assert.equal(parsePiCodexIntelligenceLevel('bogus'), 'xhigh')
  assert.equal(parsePiCodexSpeed('fast'), 'fast')
  assert.equal(parsePiCodexSpeed('bogus'), 'standard')
  assert.equal(labelForPiCodexIntelligenceLevel('xhigh'), 'Extra High')
})
