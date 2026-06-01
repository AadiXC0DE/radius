import {
  isPiInferenceProviderId,
  PI_AZURE_OPENAI_PROVIDER_ID,
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
  type PiInferenceProviderId,
} from './inference-providers'

export { PI_AZURE_OPENAI_PROVIDER_ID, PI_OPENAI_API_PROVIDER_ID, PI_OPENAI_CODEX_PROVIDER_ID }

export const PI_CODEX_DEFAULT_MODEL_ID = 'gpt-5.5'

export type PiCodexModelOption = {
  modelId: string
  runtimeModelId: string
  label: string
  description: string
  thinking: boolean
  supportsImages: boolean
  rank?: string
}

function runtimeModelId(modelId: string, providerId: PiInferenceProviderId = PI_OPENAI_CODEX_PROVIDER_ID): string {
  return `${providerId}/${modelId}`
}

export const PI_CODEX_MODELS: readonly PiCodexModelOption[] = [
  {
    modelId: 'gpt-5.5',
    runtimeModelId: runtimeModelId('gpt-5.5'),
    label: 'GPT-5.5',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
    rank: 'Default',
  },
  {
    modelId: 'gpt-5.5',
    runtimeModelId: runtimeModelId('gpt-5.5', PI_AZURE_OPENAI_PROVIDER_ID),
    label: 'GPT-5.5 (Azure Foundry)',
    description: 'Azure OpenAI Foundry deployment with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
    rank: 'Foundry',
  },
  {
    modelId: 'gpt-5.5',
    runtimeModelId: runtimeModelId('gpt-5.5', PI_OPENAI_API_PROVIDER_ID),
    label: 'GPT-5.5 (OpenAI API)',
    description: 'OpenAI API model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
    rank: 'API',
  },
  {
    modelId: 'gpt-4o',
    runtimeModelId: runtimeModelId('gpt-4o', PI_OPENAI_API_PROVIDER_ID),
    label: 'GPT-4o (OpenAI API)',
    description: 'OpenAI API model with image input for browser task regression runs.',
    thinking: false,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.4',
    runtimeModelId: runtimeModelId('gpt-5.4'),
    label: 'GPT-5.4',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.4-mini',
    runtimeModelId: runtimeModelId('gpt-5.4-mini'),
    label: 'GPT-5.4 Mini',
    description: 'Smaller ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.3-codex',
    runtimeModelId: runtimeModelId('gpt-5.3-codex'),
    label: 'GPT-5.3 Codex',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.3-codex-spark',
    runtimeModelId: runtimeModelId('gpt-5.3-codex-spark'),
    label: 'GPT-5.3 Codex Spark',
    description: 'Text-only ChatGPT Codex research preview with reasoning, 128K context, and 128K max output.',
    thinking: true,
    supportsImages: false,
  },
  {
    modelId: 'gpt-5.2-codex',
    runtimeModelId: runtimeModelId('gpt-5.2-codex'),
    label: 'GPT-5.2 Codex',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.2',
    runtimeModelId: runtimeModelId('gpt-5.2'),
    label: 'GPT-5.2',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.1-codex-max',
    runtimeModelId: runtimeModelId('gpt-5.1-codex-max'),
    label: 'GPT-5.1 Codex Max',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.1',
    runtimeModelId: runtimeModelId('gpt-5.1'),
    label: 'GPT-5.1',
    description: 'ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
  {
    modelId: 'gpt-5.1-codex-mini',
    runtimeModelId: runtimeModelId('gpt-5.1-codex-mini'),
    label: 'GPT-5.1 Codex Mini',
    description: 'Smaller ChatGPT Codex model with reasoning, image input, 272K context, and 128K max output.',
    thinking: true,
    supportsImages: true,
  },
] as const

export const PI_CODEX_DEFAULT_RUNTIME_MODEL_ID = runtimeModelId(PI_CODEX_DEFAULT_MODEL_ID)

const PI_CODEX_MODEL_IDS = new Set(PI_CODEX_MODELS.map((model) => model.modelId))
const PI_CODEX_RUNTIME_MODEL_IDS = new Set(PI_CODEX_MODELS.map((model) => model.runtimeModelId))

export type ParsedPiRuntimeModel = {
  provider: PiInferenceProviderId
  modelId: string
  runtimeModelId: string
}

export function parsePiRuntimeModel(value?: string | null): ParsedPiRuntimeModel {
  const trimmed = value?.trim()
  if (!trimmed || trimmed === 'pi-selected-model') {
    return {
      provider: PI_OPENAI_CODEX_PROVIDER_ID,
      modelId: PI_CODEX_DEFAULT_MODEL_ID,
      runtimeModelId: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
    }
  }

  const slashIndex = trimmed.indexOf('/')
  const rawProvider = slashIndex >= 0 ? trimmed.slice(0, slashIndex) : PI_OPENAI_CODEX_PROVIDER_ID
  const modelId = slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed
  const provider = isPiInferenceProviderId(rawProvider) ? rawProvider : PI_OPENAI_CODEX_PROVIDER_ID
  const candidateRuntimeModelId = runtimeModelId(modelId, provider)

  if (!PI_CODEX_MODEL_IDS.has(modelId) || !PI_CODEX_RUNTIME_MODEL_IDS.has(candidateRuntimeModelId)) {
    return {
      provider: PI_OPENAI_CODEX_PROVIDER_ID,
      modelId: PI_CODEX_DEFAULT_MODEL_ID,
      runtimeModelId: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
    }
  }

  return {
    provider,
    modelId,
    runtimeModelId: candidateRuntimeModelId,
  }
}

export function isPiCodexRuntimeModel(value?: string | null): boolean {
  const trimmed = value?.trim()
  if (!trimmed) return false
  return PI_CODEX_RUNTIME_MODEL_IDS.has(trimmed)
}
