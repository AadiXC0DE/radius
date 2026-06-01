export type PiInferenceProviderDefinition = {
  id: string
  label: string
  shortLabel: string
  logo: string
  connectedMessage: string
}

export const PI_DEFAULT_INFERENCE_PROVIDER_ID = 'openai-codex'
export const PI_OPENAI_CODEX_PROVIDER_ID = 'openai-codex'
export const PI_OPENAI_API_PROVIDER_ID = 'openai'
export const PI_AZURE_OPENAI_PROVIDER_ID = 'azure-openai'

export const PI_INFERENCE_PROVIDERS = [
  {
    id: PI_OPENAI_CODEX_PROVIDER_ID,
    label: 'Codex account',
    shortLabel: 'Codex',
    logo: 'codex',
    connectedMessage: 'Codex account connected. The coding runtime can now use your ChatGPT Codex subscription.',
  },
  {
    id: PI_OPENAI_API_PROVIDER_ID,
    label: 'OpenAI API',
    shortLabel: 'OpenAI',
    logo: 'codex',
    connectedMessage: 'OpenAI API key configured. The coding runtime can now use OpenAI API models.',
  },
  {
    id: PI_AZURE_OPENAI_PROVIDER_ID,
    label: 'Azure OpenAI',
    shortLabel: 'Azure',
    logo: 'codex',
    connectedMessage: 'Azure OpenAI key configured. The coding runtime can now use the Foundry deployment.',
  },
  {
    id: 'anthropic',
    label: 'Claude account',
    shortLabel: 'Claude',
    logo: 'anthropic',
    connectedMessage: 'Claude account connected. The coding runtime can now use your Claude subscription.',
  },
  {
    id: 'github-copilot',
    label: 'GitHub Copilot',
    shortLabel: 'Copilot',
    logo: 'github-copilot',
    connectedMessage: 'GitHub Copilot connected. The coding runtime can now use your Copilot subscription.',
  },
] as const satisfies readonly PiInferenceProviderDefinition[]

export type PiInferenceProviderId = typeof PI_INFERENCE_PROVIDERS[number]['id']
export type PiInferenceProviderLogo = typeof PI_INFERENCE_PROVIDERS[number]['logo']

const PI_INFERENCE_PROVIDER_IDS = new Set<string>(
  PI_INFERENCE_PROVIDERS.map((provider) => provider.id),
)

export function isPiInferenceProviderId(value: unknown): value is PiInferenceProviderId {
  return typeof value === 'string' && PI_INFERENCE_PROVIDER_IDS.has(value)
}

export function parsePiInferenceProviderId(value: unknown): PiInferenceProviderId {
  return isPiInferenceProviderId(value) ? value : PI_DEFAULT_INFERENCE_PROVIDER_ID
}

export function getPiInferenceProviderDefinition(
  id: PiInferenceProviderId,
): PiInferenceProviderDefinition {
  return PI_INFERENCE_PROVIDERS.find((provider) => provider.id === id)
    ?? PI_INFERENCE_PROVIDERS[0]
}
