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

/** A saved default profile can be unused. Startup must use a surviving Space
 * without recreating a deleted Space or assigning that profile implicitly. */
export function spaceForInitialBrowserWindow(
  spaces: readonly BrowserShellSpace[],
  lastSpaceId: string | undefined,
  preferredProfileId: string,
): BrowserShellSpace | null {
  return spaces.find(space => space.id === lastSpaceId)
    ?? spaces.find(space => space.profileId === preferredProfileId)
    ?? spaces[0] ?? null
}
