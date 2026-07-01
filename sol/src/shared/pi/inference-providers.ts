export type PiInferenceProviderAuthKind = 'oauth' | 'api-key' | 'ambient' | 'custom'

export type PiInferenceProviderCategory =
  | 'subscription'
  | 'api-key'
  | 'cloud'
  | 'gateway'
  | 'custom'

export type PiInferenceProviderLogo =
  | 'pi'
  | 'cursor'
  | 'codex'
  | 'claude'
  | 'anthropic'
  | 'github-copilot'
  | 'openai'
  | 'azureai'
  | 'deepseek'
  | 'gemini'
  | 'vertexai'
  | 'bedrock'
  | 'mistral'
  | 'xai'
  | 'openrouter'
  | 'vercel'
  | 'cloudflare'
  | 'workersai'
  | 'zai'
  | 'kimi'
  | 'moonshot'
  | 'minimax'

export type PiInferenceProviderDefinition = {
  id: string
  label: string
  shortLabel: string
  logo: PiInferenceProviderLogo
  category: PiInferenceProviderCategory
  authKind: PiInferenceProviderAuthKind
  description: string
  overview: string
  connectedMessage: string
  authJsonKey?: string
  envVars?: readonly string[]
  requiredEnvVars?: readonly string[]
  requiredAnyEnvVars?: readonly string[]
  docsUrl?: string
  modelHighlights?: readonly string[]
}

export const PI_DEFAULT_INFERENCE_PROVIDER_ID = 'openai-codex'
export const PI_OPENAI_CODEX_PROVIDER_ID = 'openai-codex'
export const PI_OPENAI_API_PROVIDER_ID = 'openai'
export const PI_AZURE_OPENAI_PROVIDER_ID = 'azure-openai-responses'
export const PI_LEGACY_AZURE_OPENAI_PROVIDER_ID = 'azure-openai'

const PI_PROVIDER_DOCS_URL = 'https://pi.dev/docs/latest/providers'
const PI_MODELS_DOCS_URL = 'https://pi.dev/docs/latest/models'
const PI_CUSTOM_PROVIDER_DOCS_URL = 'https://pi.dev/docs/latest/custom-provider'

function provider<const T extends Omit<PiInferenceProviderDefinition, 'authJsonKey' | 'docsUrl'> & {
    authJsonKey?: string
    docsUrl?: string
  },
>(definition: T): T & { authJsonKey: string; docsUrl: string } {
  return {
    authJsonKey: definition.id,
    docsUrl: PI_PROVIDER_DOCS_URL,
    ...definition,
  }
}

const PI_INFERENCE_PROVIDER_DEFINITIONS = [
  provider({
    id: PI_OPENAI_CODEX_PROVIDER_ID,
    label: 'Codex account',
    shortLabel: 'Codex',
    logo: 'codex',
    category: 'subscription',
    authKind: 'oauth',
    description: 'ChatGPT Codex subscription',
    overview: 'Use your Codex subscription to access OpenAI managed coding models.',
    connectedMessage: 'Codex account connected. The coding runtime can now use your ChatGPT Codex subscription.',
    modelHighlights: ['GPT-5.5', 'GPT-5.4', 'GPT-5.3 Codex'],
  }),
  provider({
    id: 'anthropic',
    label: 'Claude account',
    shortLabel: 'Claude',
    logo: 'claude',
    category: 'subscription',
    authKind: 'oauth',
    description: 'Claude subscription or API key',
    overview: 'Connect your Claude account for Anthropic coding models.',
    connectedMessage: 'Claude account connected. The coding runtime can now use your Claude subscription.',
    envVars: ['ANTHROPIC_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
    modelHighlights: ['Claude Opus 4.8', 'Claude Sonnet 4.6', 'Claude Haiku 4.5'],
  }),
  provider({
    id: 'github-copilot',
    label: 'GitHub Copilot',
    shortLabel: 'Copilot',
    logo: 'github-copilot',
    category: 'subscription',
    authKind: 'oauth',
    description: 'GitHub Copilot entitlement',
    overview: 'Use your GitHub Copilot entitlement as an inference provider.',
    connectedMessage: 'GitHub Copilot connected. The coding runtime can now use your Copilot subscription.',
    envVars: ['COPILOT_GITHUB_TOKEN'],
    modelHighlights: ['Copilot model catalog'],
  }),
  provider({
    id: PI_OPENAI_API_PROVIDER_ID,
    label: 'OpenAI API key',
    shortLabel: 'OpenAI',
    logo: 'openai',
    category: 'api-key',
    authKind: 'api-key',
    description: 'OpenAI API key',
    overview: 'Bring your own OpenAI API key for direct access to OpenAI models.',
    connectedMessage: 'OpenAI API key configured. The coding runtime can now use OpenAI API models.',
    envVars: ['OPENAI_API_KEY'],
    modelHighlights: ['GPT-5', 'GPT-4o', 'o-series'],
  }),
  provider({
    id: PI_AZURE_OPENAI_PROVIDER_ID,
    label: 'Azure OpenAI',
    shortLabel: 'Azure',
    logo: 'azureai',
    category: 'cloud',
    authKind: 'api-key',
    description: 'Azure OpenAI Responses',
    overview: 'Connect an Azure OpenAI deployment hosted in Azure AI Foundry.',
    connectedMessage: 'Azure OpenAI key configured. The coding runtime can now use the Foundry deployment.',
    envVars: ['AZURE_OPENAI_API_KEY'],
    requiredAnyEnvVars: ['AZURE_OPENAI_BASE_URL', 'AZURE_OPENAI_RESOURCE_NAME'],
    modelHighlights: ['Azure deployments', 'GPT-5', 'GPT-4o'],
  }),
  provider({
    id: 'deepseek',
    label: 'DeepSeek',
    shortLabel: 'DeepSeek',
    logo: 'deepseek',
    category: 'api-key',
    authKind: 'api-key',
    description: 'DeepSeek API key',
    overview: 'Bring your own DeepSeek API key for direct access to DeepSeek models.',
    connectedMessage: 'DeepSeek API key configured.',
    envVars: ['DEEPSEEK_API_KEY'],
    modelHighlights: ['DeepSeek V3', 'DeepSeek R1'],
  }),
  provider({
    id: 'google',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    logo: 'gemini',
    category: 'api-key',
    authKind: 'api-key',
    description: 'Gemini API key',
    overview: 'Bring your own Gemini API key for direct access to Google Generative AI models.',
    connectedMessage: 'Google Gemini API key configured.',
    envVars: ['GEMINI_API_KEY'],
    modelHighlights: ['Gemini', 'Gemma'],
  }),
  provider({
    id: 'google-vertex',
    label: 'Google Vertex AI',
    shortLabel: 'Vertex',
    logo: 'vertexai',
    category: 'cloud',
    authKind: 'ambient',
    description: 'Vertex AI project credentials',
    overview: 'Use Google Cloud credentials, project, and location settings to access Vertex AI models.',
    connectedMessage: 'Google Vertex AI credentials configured.',
    envVars: ['GOOGLE_CLOUD_API_KEY'],
    requiredEnvVars: ['GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION'],
    modelHighlights: ['Gemini on Vertex', 'Claude on Vertex'],
  }),
  provider({
    id: 'amazon-bedrock',
    label: 'Amazon Bedrock',
    shortLabel: 'Bedrock',
    logo: 'bedrock',
    category: 'cloud',
    authKind: 'ambient',
    description: 'AWS credentials',
    overview: 'Use AWS credentials to access Amazon Bedrock models.',
    connectedMessage: 'Amazon Bedrock credentials configured.',
    requiredAnyEnvVars: [
      'AWS_PROFILE',
      'AWS_ACCESS_KEY_ID',
      'AWS_BEARER_TOKEN_BEDROCK',
      'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
      'AWS_CONTAINER_CREDENTIALS_FULL_URI',
      'AWS_WEB_IDENTITY_TOKEN_FILE',
    ],
    modelHighlights: ['Claude on Bedrock', 'Nova', 'Llama'],
  }),
  provider({
    id: 'mistral',
    label: 'Mistral',
    shortLabel: 'Mistral',
    logo: 'mistral',
    category: 'api-key',
    authKind: 'api-key',
    description: 'Mistral API key',
    overview: 'Bring your own Mistral API key for direct access to Mistral models.',
    connectedMessage: 'Mistral API key configured.',
    envVars: ['MISTRAL_API_KEY'],
    modelHighlights: ['Mistral Large', 'Devstral', 'Codestral'],
  }),
  provider({
    id: 'xai',
    label: 'xAI',
    shortLabel: 'xAI',
    logo: 'xai',
    category: 'api-key',
    authKind: 'api-key',
    description: 'xAI API key',
    overview: 'Bring your own xAI API key for direct access to Grok models.',
    connectedMessage: 'xAI API key configured.',
    envVars: ['XAI_API_KEY'],
    modelHighlights: ['Grok model catalog'],
  }),
  provider({
    id: 'openrouter',
    label: 'OpenRouter',
    shortLabel: 'OpenRouter',
    logo: 'openrouter',
    category: 'gateway',
    authKind: 'api-key',
    description: 'OpenRouter API key',
    overview: 'Bring your own OpenRouter API key to route Pi requests across OpenRouter models.',
    connectedMessage: 'OpenRouter API key configured.',
    envVars: ['OPENROUTER_API_KEY'],
    modelHighlights: ['OpenRouter model catalog'],
  }),
  provider({
    id: 'vercel-ai-gateway',
    label: 'Vercel AI Gateway',
    shortLabel: 'Vercel',
    logo: 'vercel',
    category: 'gateway',
    authKind: 'api-key',
    description: 'AI Gateway API key',
    overview: 'Bring your own AI Gateway API key to route Pi requests through Vercel AI Gateway.',
    connectedMessage: 'Vercel AI Gateway key configured.',
    envVars: ['AI_GATEWAY_API_KEY'],
    modelHighlights: ['AI Gateway model catalog'],
  }),
  provider({
    id: 'cloudflare-ai-gateway',
    label: 'Cloudflare AI Gateway',
    shortLabel: 'Cloudflare',
    logo: 'cloudflare',
    category: 'gateway',
    authKind: 'api-key',
    description: 'Cloudflare gateway token',
    overview: 'Bring your own Cloudflare gateway token to route OpenAI, Anthropic, or Workers AI models.',
    connectedMessage: 'Cloudflare AI Gateway credentials configured.',
    envVars: ['CLOUDFLARE_API_KEY'],
    requiredEnvVars: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_GATEWAY_ID'],
    modelHighlights: ['OpenAI passthrough', 'Anthropic passthrough', 'Workers AI'],
  }),
  provider({
    id: 'cloudflare-workers-ai',
    label: 'Cloudflare Workers AI',
    shortLabel: 'Workers AI',
    logo: 'workersai',
    category: 'cloud',
    authKind: 'api-key',
    description: 'Cloudflare Workers AI token',
    overview: 'Bring your own Cloudflare API token and account ID for Workers AI models.',
    connectedMessage: 'Cloudflare Workers AI credentials configured.',
    envVars: ['CLOUDFLARE_API_KEY'],
    requiredEnvVars: ['CLOUDFLARE_ACCOUNT_ID'],
    modelHighlights: ['Workers AI model catalog'],
  }),
  provider({
    id: 'zai',
    label: 'ZAI',
    shortLabel: 'ZAI',
    logo: 'zai',
    category: 'api-key',
    authKind: 'api-key',
    description: 'ZAI API key',
    overview: 'Bring your own ZAI API key for direct access to GLM models.',
    connectedMessage: 'ZAI API key configured.',
    envVars: ['ZAI_API_KEY'],
    modelHighlights: ['GLM models'],
  }),
  provider({
    id: 'kimi-coding',
    label: 'Kimi For Coding',
    shortLabel: 'Kimi',
    logo: 'kimi',
    category: 'api-key',
    authKind: 'api-key',
    description: 'Kimi API key',
    overview: 'Bring your own Kimi API key for direct access to Moonshot/Kimi coding models.',
    connectedMessage: 'Kimi API key configured.',
    envVars: ['KIMI_API_KEY'],
    modelHighlights: ['Kimi coding models'],
  }),
  provider({
    id: 'moonshotai',
    label: 'Moonshot AI',
    shortLabel: 'Moonshot',
    logo: 'moonshot',
    category: 'api-key',
    authKind: 'api-key',
    description: 'Moonshot API key',
    overview: 'Bring your own Moonshot API key for direct access to Kimi models.',
    connectedMessage: 'Moonshot API key configured.',
    envVars: ['MOONSHOT_API_KEY'],
    modelHighlights: ['Kimi K2', 'Moonshot models'],
  }),
  provider({
    id: 'minimax',
    label: 'MiniMax',
    shortLabel: 'MiniMax',
    logo: 'minimax',
    category: 'api-key',
    authKind: 'api-key',
    description: 'MiniMax API key',
    overview: 'Bring your own MiniMax API key for direct access to MiniMax models.',
    connectedMessage: 'MiniMax API key configured.',
    envVars: ['MINIMAX_API_KEY'],
    modelHighlights: ['MiniMax M2'],
  }),
] as const satisfies readonly PiInferenceProviderDefinition[]

type PiInferenceProviderDefinitionEntry = typeof PI_INFERENCE_PROVIDER_DEFINITIONS[number]
type PiInferenceProviderDefinitionId = PiInferenceProviderDefinitionEntry['id']

const PI_INFERENCE_PROVIDER_DISPLAY_ORDER = [
  // Mainstream coding plans.
  PI_OPENAI_CODEX_PROVIDER_ID,
  'anthropic',
  'github-copilot',
  PI_OPENAI_API_PROVIDER_ID,
  'google',
  'deepseek',
  'mistral',
  'xai',
  'openrouter',

  // Enterprise and platform services.
  PI_AZURE_OPENAI_PROVIDER_ID,
  'amazon-bedrock',
  'google-vertex',
  'vercel-ai-gateway',
  'cloudflare-ai-gateway',
  'cloudflare-workers-ai',

  // Regional and China-specific plans.
  'kimi-coding',
  'moonshotai',
  'minimax',
  'zai',
] as const satisfies readonly PiInferenceProviderDefinitionId[]

const PI_INFERENCE_PROVIDER_DISPLAY_RANK = new Map<PiInferenceProviderDefinitionId, number>(
  PI_INFERENCE_PROVIDER_DISPLAY_ORDER.map((providerId, index) => [providerId, index]),
)

export const PI_INFERENCE_PROVIDERS = Object.freeze(
  [...PI_INFERENCE_PROVIDER_DEFINITIONS].sort((left, right) => {
    const leftRank = PI_INFERENCE_PROVIDER_DISPLAY_RANK.get(left.id)
    const rightRank = PI_INFERENCE_PROVIDER_DISPLAY_RANK.get(right.id)
    return (leftRank ?? Number.MAX_SAFE_INTEGER) - (rightRank ?? Number.MAX_SAFE_INTEGER)
  }),
)

export const PI_CUSTOM_PROVIDER_ROW = {
  id: 'custom-providers',
  label: 'Custom Providers',
  shortLabel: 'Custom',
  logo: 'pi',
  category: 'custom',
  authKind: 'custom',
  description: 'models.json and extensions',
  overview: 'Add custom providers through Pi models.json or extensions for Ollama, LM Studio, vLLM, proxies, or private APIs.',
  connectedMessage: 'Custom provider configuration opened.',
  docsUrl: PI_CUSTOM_PROVIDER_DOCS_URL,
  modelHighlights: ['Ollama', 'LM Studio', 'vLLM', 'OpenAI-compatible APIs'],
} as const

export type PiInferenceProviderId = typeof PI_INFERENCE_PROVIDERS[number]['id']
export type PiCustomProviderRowId = typeof PI_CUSTOM_PROVIDER_ROW.id

const PI_INFERENCE_PROVIDER_IDS = new Set<string>(
  PI_INFERENCE_PROVIDERS.map((provider) => provider.id),
)

const PI_INFERENCE_PROVIDER_ALIASES: Record<string, PiInferenceProviderId> = {
  [PI_LEGACY_AZURE_OPENAI_PROVIDER_ID]: PI_AZURE_OPENAI_PROVIDER_ID,
}

export function isPiInferenceProviderId(value: unknown): value is PiInferenceProviderId {
  return typeof value === 'string' && PI_INFERENCE_PROVIDER_IDS.has(value)
}

export function parsePiInferenceProviderId(value: unknown): PiInferenceProviderId {
  if (isPiInferenceProviderId(value)) return value
  if (typeof value === 'string' && value in PI_INFERENCE_PROVIDER_ALIASES) {
    return PI_INFERENCE_PROVIDER_ALIASES[value]
  }
  return PI_DEFAULT_INFERENCE_PROVIDER_ID
}

export function getPiInferenceProviderDefinition(
  id: PiInferenceProviderId,
): PiInferenceProviderDefinition {
  return PI_INFERENCE_PROVIDERS.find((provider) => provider.id === id)
    ?? PI_INFERENCE_PROVIDERS[0]
}

export function getPiProviderDocsUrl(provider: PiInferenceProviderDefinition): string {
  if (provider.authKind === 'custom') return PI_CUSTOM_PROVIDER_DOCS_URL
  if (provider.category === 'custom') return PI_MODELS_DOCS_URL
  return provider.docsUrl ?? PI_PROVIDER_DOCS_URL
}
