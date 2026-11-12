import type { BrowserShellSpace } from '@shared/profiles/spaces'

/** Profile menus name a sign-in identity; Space ids are independent of it. */
export function spaceIdForProfileSelection(
  spaces: readonly Pick<BrowserShellSpace, 'id' | 'profileId'>[],
  profileId: string,
  currentSpaceId: string | null,
): string | null {
  const current = spaces.find(space => space.id === currentSpaceId && space.profileId === profileId)
  return current?.id ?? spaces.find(space => space.profileId === profileId)?.id ?? null
}
