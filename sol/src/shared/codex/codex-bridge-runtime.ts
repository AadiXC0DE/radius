export const CODEX_BRIDGE_PROVIDER_ID = 'codex-bridge' as const
export const CODEX_BRIDGE_DEFAULT_MODEL_ID = 'default' as const
export const CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID =
  `${CODEX_BRIDGE_PROVIDER_ID}/${CODEX_BRIDGE_DEFAULT_MODEL_ID}` as const

export function isCodexBridgeRuntimeModel(model?: string | null): boolean {
  const value = model?.trim()
  return Boolean(value && (
    value === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID ||
    value.startsWith(`${CODEX_BRIDGE_PROVIDER_ID}/`)
  ))
}

export function codexModelFromRuntimeModel(model?: string | null): string | undefined {
  const value = model?.trim()
  if (!value || value === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID) return undefined
  if (value.startsWith(`${CODEX_BRIDGE_PROVIDER_ID}/`)) {
    const codexModel = value.slice(CODEX_BRIDGE_PROVIDER_ID.length + 1).trim()
    return codexModel && codexModel !== CODEX_BRIDGE_DEFAULT_MODEL_ID ? codexModel : undefined
  }
  return value
}
