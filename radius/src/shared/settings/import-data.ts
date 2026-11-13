/** Settings import routes are independent of the onboarding wizard. */
import {
  CHROMIUM_IMPORT_SOURCES,
  type ChromiumImportSource,
} from '../profiles/import-sources'
export const SETTINGS_IMPORT_BROWSERS = Object.keys(
  CHROMIUM_IMPORT_SOURCES,
) as ChromiumImportSource[]
export type SettingsImportBrowser = ChromiumImportSource
export type SettingsImportSource =
  | SettingsImportBrowser
  | 'all'
  | 'safari'
  | 'firefox'
  | 'zen'
  | 'password-file'
  | 'bookmark-file'
  | 'history-file'
  | 'contacts'
export type SettingsImportKind =
  | 'browser'
  | 'tabs'
  | 'passwords'
  | 'autofill'
  | 'firefox'
  | 'bookmarks'
  | 'history'
  | 'extensions'
export type SettingsImportOperation =
  | 'open'
  | 'source'
  | 'access'
  | 'select'
  | 'destination'
  | 'open-tabs'
  | 'file'
  | 'start'
  | 'retry'
  | 'back'
  | 'stop'
  | 'trash'
  | 'open-safari'
  | 'export-bookmarks'
  | 'keep-history'
  | 'history-source'
export type SettingsImportAction = {
  type: 'import-data'
  operation: SettingsImportOperation
  kind?: SettingsImportKind
  source?: SettingsImportSource
  id?: string
  enabled?: boolean
  /** Destination selected in Profiles before entering the import flow. */
  profileId?: string
}
const sourceNames: Partial<Record<SettingsImportSource, string>> = {
  all: 'All Browsers',
  'password-file': 'CSV File…',
  'bookmark-file': 'HTML File…',
  'history-file': 'JSON or CSV File…',
  contacts: 'Your Card in Contacts',
}
export const importSourceName = (source: SettingsImportSource): string =>
  sourceNames[source] ?? source[0].toUpperCase() + source.slice(1)
export function importSources(
  kind: SettingsImportKind,
): SettingsImportSource[] {
  switch (kind) {
    case 'passwords':
      return [
        'all',
        ...SETTINGS_IMPORT_BROWSERS,
        'safari',
        'firefox',
        'zen',
        'password-file',
      ]
    case 'autofill':
      return ['all', ...SETTINGS_IMPORT_BROWSERS, 'safari', 'contacts']
    case 'firefox':
      return ['firefox', 'zen']
    case 'bookmarks':
      return ['bookmark-file']
    case 'history':
      return [...SETTINGS_IMPORT_BROWSERS, 'firefox', 'zen', 'history-file']
    case 'browser':
      return [...SETTINGS_IMPORT_BROWSERS, 'safari', 'firefox', 'zen']
    default:
      return [...SETTINGS_IMPORT_BROWSERS]
  }
}
