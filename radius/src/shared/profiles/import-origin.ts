/** Source identity survives renames and changes to a Space's sign-in Profile. */
export type BrowserImportOrigin = {
  browser: string
  profileName: string
  profileKey: string
  spaceName?: string
  spaceId?: string
  importedAt: number
}

export function parseBrowserImportOrigin(value: unknown): BrowserImportOrigin | null {
  if (!value || typeof value !== 'object') return null
  const input = value as Record<string, unknown>
  const text = (key: string) => typeof input[key] === 'string' && (input[key] as string).length > 0
    && (input[key] as string).length <= 1024 && ![...(input[key] as string)].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  if (!text('browser') || !text('profileName') || !text('profileKey')
    || typeof input.importedAt !== 'number' || !Number.isFinite(input.importedAt)) return null
  if (input.spaceName !== undefined && !text('spaceName')) return null
  if (input.spaceId !== undefined && !text('spaceId')) return null
  return { browser: input.browser as string, profileName: input.profileName as string,
    profileKey: input.profileKey as string, importedAt: input.importedAt,
    ...(input.spaceName ? { spaceName: input.spaceName as string } : {}),
    ...(input.spaceId ? { spaceId: input.spaceId as string } : {}) }
}
