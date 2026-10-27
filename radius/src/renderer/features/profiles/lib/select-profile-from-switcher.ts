import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

export function selectProfileFromSwitcher(
  currentProfile: Pick<BrowserShellProfileRecord, 'offTheRecord'> | null,
  profileId: string,
  commands: { switchProfile: (id: string) => Promise<void>; openProfileWindow: (id: string) => Promise<void> },
): Promise<void> {
  // Private windows have no Space and must never lend their session to one.
  return currentProfile && !currentProfile.offTheRecord
    ? commands.switchProfile(profileId)
    : commands.openProfileWindow(profileId)
}
