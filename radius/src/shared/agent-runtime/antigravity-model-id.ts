const MODEL_PREFIX = 'antigravity:'
export const ANTIGRAVITY_DEFAULT_MODEL = 'antigravity-default'

export function antigravityRuntimeModelId(modelId: string): string {
  return MODEL_PREFIX + modelId
}

export function antigravityNativeModelId(model?: string | null): string | undefined {
  if (!model?.startsWith(MODEL_PREFIX)) return undefined
  return model.slice(MODEL_PREFIX.length) || undefined
}
