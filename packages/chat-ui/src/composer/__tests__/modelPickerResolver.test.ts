import { describe, expect, it } from 'vitest'

import * as modelPickerResolver from '@inspector/chat-core/model-picker'

const policy = {
  maxPrimaryModels: 3,
  primaryCanonicalModelIds: ['sol', 'terra', 'luna'],
} as const

describe('resolveModelPicker', () => {
  it('applies canonical presentation policy independently from defaults and selection', () => {
    const result = modelPickerResolver.resolveModelPicker({
      models: [
        { id: 'default', canonicalModelId: 'other' },
        { id: 'sol-runtime', canonicalModelId: 'sol' },
        { id: 'terra-runtime', canonicalModelId: 'terra' },
        { id: 'luna-runtime', canonicalModelId: 'luna' },
      ],
      presentationPolicy: policy,
      selectedModelId: 'default',
      defaultModelId: 'default',
    })

    expect(result.primaryModels.map((model) => model.id)).toEqual([
      'sol-runtime',
      'terra-runtime',
      'luna-runtime',
    ])
    expect(result.overflowModels.map((model) => model.id)).toEqual(['default'])
    expect(result.selectedModelId).toBe('default')
    expect(result.defaultModelId).toBe('default')
  })

  it('fills missing preferred slots in provider order and returns fewer than three when necessary', () => {
    const result = modelPickerResolver.resolveModelPicker({
      models: [
        { id: 'other' },
        { id: 'sol-runtime', canonicalModelId: 'sol' },
      ],
      presentationPolicy: policy,
    })

    expect(result.primaryModels.map((model) => model.id)).toEqual(['sol-runtime', 'other'])
    expect(result.overflowModels).toEqual([])
  })

  it('chooses one concrete runtime identity for a promoted canonical model', () => {
    const result = modelPickerResolver.resolveModelPicker({
      models: [
        {
          id: 'alias',
          runtimeModelId: 'opus',
          resolvedModelId: 'claude-opus-5',
          canonicalModelId: 'claude-opus-5',
          alias: true,
        },
        {
          id: 'concrete',
          runtimeModelId: 'claude-opus-5',
          resolvedModelId: 'claude-opus-5',
          canonicalModelId: 'claude-opus-5',
          alias: false,
        },
        { id: 'other' },
      ],
      presentationPolicy: {
        maxPrimaryModels: 1,
        primaryCanonicalModelIds: ['claude-opus-5'],
      },
      selectedModelId: 'alias',
    })

    expect(result.primaryModels.map((model) => model.id)).toEqual(['concrete'])
    expect(result.overflowModels.map((model) => model.id)).toEqual(['other'])
    expect(result.selectedModelId).toBe('concrete')
  })

  it('excludes hidden and unavailable models from every picker tier', () => {
    const result = modelPickerResolver.resolveModelPicker({
      models: [
        { id: 'hidden-sol', canonicalModelId: 'sol', hidden: true },
        { id: 'unavailable-terra', canonicalModelId: 'terra', available: false },
        { id: 'luna-runtime', canonicalModelId: 'luna' },
      ],
      presentationPolicy: policy,
      selectedModelId: 'hidden-sol',
    })

    expect(result.primaryModels.map((model) => model.id)).toEqual(['luna-runtime'])
    expect(result.overflowModels).toEqual([])
    expect(result.selectedModelId).toBe('luna-runtime')
  })
})
