import type { BookmarkBarVisibilityPreference } from '@shared/settings/contracts'
import { useSettingsPreferencesSnapshot } from '@renderer/features/settings/hooks/use-settings-preferences-snapshot'

export function parseBookmarkBarVisibilityPreference(value: unknown): BookmarkBarVisibilityPreference {
  if (value === 'always' || value === 'newtab' || value === 'never') return value
  return 'newtab'
}

export function useBookmarkBarVisibilityPreference(): BookmarkBarVisibilityPreference {
  const { preferences } = useSettingsPreferencesSnapshot()
  return parseBookmarkBarVisibilityPreference(preferences.bookmarkBarVisibility)
}
