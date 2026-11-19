import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import type { NativeSettingsAction } from '@shared/settings/types'
import { SavedDataLibrary } from './saved-data-library'
import { buildSavedDataLibraryPane } from './saved-data-settings'
import { readSavedDataMetadata } from './saved-data-reader'

const library = new SavedDataLibrary({ profiles: () => getProfileRegistry().listProfiles(), read: readSavedDataMetadata })
export const getSavedDataLibrarySnapshot = () => buildSavedDataLibraryPane(library.state)
export const leaveSavedDataLibrary = () => library.leave()
export const handleSavedDataAction = (action: Extract<NativeSettingsAction, { type: 'saved-data' }>, refresh: () => void) => library.handle(action, refresh)
