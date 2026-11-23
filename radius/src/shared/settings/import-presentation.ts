import { importSourceName, importSources, type SettingsImportKind } from './import-data'
import type { NativeSettingsInfoRowSnapshot, NativeSettingsMenuOptionSnapshot, SettingsSectionId } from './types'

export function settingsImportSection(kind: SettingsImportKind): SettingsSectionId {
  if (kind === 'tabs') return 'spaces'
  if (kind === 'extensions') return 'extensions'
  if (kind === 'passwords') return 'general'
  if (kind === 'autofill') return kind
  return 'profiles'
}

export function settingsImportSourceOptions(kind: SettingsImportKind): NativeSettingsMenuOptionSnapshot[] {
  return importSources(kind).map((source, index) => ({
    id: source,
    label: importSourceName(source),
    separatorBefore: index > 0 && ['safari', 'password-file', 'history-file'].includes(source),
    actionPayload: { type: 'import-data', operation: 'source', source, kind },
  }))
}

/** Shared by each owning Settings section; never starts an import by itself. */
export function settingsImportRow(kind: SettingsImportKind, label: string): NativeSettingsInfoRowSnapshot {
  if (kind === 'browser') {
    return { id: 'import-browser', label, buttonLabel: 'Bring In…', actionPayload: { type: 'import-chrome-profile' } }
  }
  return {
    id: `import-${kind}`,
    label,
    menuOptions: [
      { id: 'choose', label: 'Bring In…', disabled: true, selected: true, actionPayload: { type: 'noop' } },
      ...settingsImportSourceOptions(kind),
    ],
  }
}
