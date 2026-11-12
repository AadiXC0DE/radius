/**
 * Drops the shell windows from a target list. The shell mirrors the active
 * tab's title into its own document.title, so an unfiltered diff reported it
 * as a second "changed" target on every page retitle (915 of 2,020 changed
 * entries on fleet-250-1111-gpt61sol-900s-r1). It is never claimable; popups
 * are separate windows and stay in.
 */
export function withoutShellWindowContents<T extends { id: number }>(
  candidates: T[],
  shellWebContentsIds: ReadonlySet<number>,
): T[] {
  return shellWebContentsIds.size === 0
    ? candidates
    : candidates.filter((candidate) => !shellWebContentsIds.has(candidate.id))
}
