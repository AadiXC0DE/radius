import type { NativeSettingsInfoRowSnapshot as Row, NativeSettingsPaneSnapshot } from '@shared/settings/types'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { getDefaultPasswordProviderSnapshots } from '@shared/passwords/provider-capabilities'
import { PASSWORD_PROVIDER_NAMES, passwordProviderStatus } from '@shared/passwords/provider-presentation'

export type SavedDataKind = 'passwords' | 'autofill'
export type SavedDataItem = {
  id: string
  profileId: string
  profileName: string
  kind: 'password' | 'card' | 'address'
  title: string
  subtitle: string
}
export type SavedDataState = {
  kind: SavedDataKind; items: SavedDataItem[]; busy: boolean; loaded: boolean
  errors: string[]; query: string; page: number
}
const manageUrl = (kind: SavedDataItem['kind']) => kind === 'password'
  ? 'radius://password-manager/passwords' : kind === 'card' ? 'radius://settings/payments' : 'radius://settings/addresses'

/** One metadata entry point across Profiles; this is not a canonical vault. */
export function buildSavedDataPane(kind: SavedDataKind, profiles: readonly BrowserShellProfileRecord[]): NativeSettingsPaneSnapshot {
  const passwords = kind === 'passwords'
  const rows: Row[] = [
    { id: 'saved-data-library', label: passwords ? 'Saved in Radius' : 'Cards and addresses',
      description: passwords ? 'Browse saved logins across Profiles. Each login remains in its source Profile.' : 'From all your profiles.', buttonLabel: 'Open', leadingIcon: passwords ? 'key' : 'creditcard',
      actionPayload: { type: 'saved-data', operation: 'open', kind } },
  ]
  // The engine's full manager remains the editor until the native management
  // bridge can carry authenticated operations without exporting secrets.
  if (profiles.length) rows.push({ id: 'saved-data-options', label: passwords ? 'Password options' : 'Autofill options',
    menuOptions: [
      { id: 'choose', label: 'Manage…', selected: true, disabled: true, actionPayload: { type: 'noop' } },
      ...profiles.map(profile => ({ id: profile.id, label: profile.name,
        actionPayload: { type: 'open-profile-url' as const, profileId: profile.id,
          url: passwords ? 'radius://password-manager/settings' : 'radius://settings/autofill' } })),
    ] })
  if (passwords) {
    const providers = getDefaultPasswordProviderSnapshots()
    const radius = providers.find(provider => provider.providerId === 'radius')
    if (radius) rows.push({ id: 'password-storage-status', label: 'Password storage', ...passwordProviderStatus(radius), kind: 'note' })
    rows.push({ id: 'password-provider-heading', label: 'External password managers', kind: 'section-header' })
    for (const provider of providers.filter(provider => provider.providerId !== 'radius')) rows.push({
      id: `password-provider-${provider.providerId}`, label: PASSWORD_PROVIDER_NAMES[provider.providerId],
      ...passwordProviderStatus(provider), kind: 'note',
    })
    rows.push({ id: 'password-provider-import-note', label: 'Importing is separate from connecting',
      description: 'Bring In copies selected credentials into the chosen Radius Profile. It does not connect the source password manager or move its vault.', kind: 'note' })
  }
  return { id: kind, label: passwords ? 'Passwords' : 'Autofill', title: passwords ? 'Passwords' : 'Autofill',
    description: passwords ? 'Browse profile-owned logins and check password-manager availability.' : 'Your cards and addresses, in one place.',
    kind: 'rows', toolbarLabel: passwords ? 'Passwords' : 'Autofill', toolbarIcon: passwords ? 'key' : 'creditcard', rows }
}

export function buildSavedDataLibraryPane(state: SavedDataState): NativeSettingsPaneSnapshot {
  const filtered = state.items.filter(item => `${item.title} ${item.subtitle} ${item.profileName}`.toLocaleLowerCase().includes(state.query.toLocaleLowerCase()))
  const page = Math.min(state.page, Math.max(0, Math.ceil(filtered.length / 50) - 1))
  const rows: Row[] = [
    { id: 'saved-data-search', label: 'Search', kind: 'input', inputValue: state.query, placeholder: 'Search saved items',
      actionPayload: { type: 'saved-data', operation: 'search', kind: state.kind } },
    { id: 'saved-data-refresh', label: state.busy ? 'Loading saved items…' : `${filtered.length} saved ${filtered.length === 1 ? 'item' : 'items'}`,
      statusAccessory: state.busy ? 'loading' : 'none', buttonLabel: 'Refresh', buttonEnabled: !state.busy,
      actionPayload: { type: 'saved-data', operation: 'refresh', kind: state.kind } },
    ...state.errors.map((error, i): Row => ({ id: `saved-data-error-${i}`, label: error, kind: 'note' })),
    ...filtered.slice(page * 50, (page + 1) * 50).map((item): Row => ({ id: `saved-${item.id}`, label: item.title,
      description: [item.subtitle, item.profileName].filter(Boolean).join(' · '), buttonLabel: 'Manage',
      leadingIcon: item.kind === 'password' ? 'key' : item.kind === 'card' ? 'creditcard' : 'person.crop.rectangle',
      actionPayload: { type: 'open-profile-url', profileId: item.profileId, url: manageUrl(item.kind) } })),
  ]
  if (!state.busy && state.loaded && !filtered.length && !state.errors.length) rows.push({
    id: 'saved-data-empty', label: state.query ? 'No matching items.' : state.kind === 'passwords' ? 'No saved passwords yet.' : 'No saved cards or addresses yet.', kind: 'note',
  })
  if (filtered.length > 50) rows.push({ id: 'saved-data-pages', label: 'Page', menuOptions: Array.from({ length: Math.ceil(filtered.length / 50) }, (_, index) => ({
    id: String(index), label: `${index + 1} of ${Math.ceil(filtered.length / 50)}`, selected: page === index,
    actionPayload: { type: 'saved-data' as const, operation: 'page' as const, kind: state.kind, page: index },
  })) })
  return { id: 'saved-data', parentPaneId: state.kind, label: 'Saved in Radius', title: state.kind === 'passwords' ? 'Saved passwords' : 'Cards and addresses',
    toolbarLabel: 'Saved in Radius', toolbarIcon: state.kind === 'passwords' ? 'key' : 'creditcard', kind: 'rows', rows }
}
