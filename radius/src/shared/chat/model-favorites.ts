/** Per-model patches let the main process serialize writes from different surfaces. */
export function parseModelFavorites(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([key, favorite]) =>
    key.length > 0 && typeof favorite === 'boolean',
  ))
}

export function mergeModelFavorites(current: unknown, patch: unknown): Record<string, boolean> {
  return { ...parseModelFavorites(current), ...parseModelFavorites(patch) }
}
