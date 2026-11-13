import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { buildSpaceSettingsSnapshot } from '../../../src/main/features/settings/space-settings-snapshot'
import { SettingsImportFlow } from '../../../src/main/features/settings/import-data/flow'
import { arrangeSettingsImports } from '../../../src/main/features/settings/import-data/presentation'
import { buildSavedDataPane, buildSavedDataLibraryPane } from '../../../src/main/features/settings/saved-data-settings'
import type { NativeSettingsPaneSnapshot, SettingsSectionId } from '../../../src/shared/settings/types'

async function main() {
  const panes: Record<string, NativeSettingsPaneSnapshot> = {}
  let discoveryGate: Promise<void> | undefined
  let importGate: Promise<void> | undefined
  let discoveryOutcome: 'normal' | 'error' | 'empty' = 'normal'
  const flow = new SettingsImportFlow({
    discover: async (kind, source) => {
      await discoveryGate
      if (discoveryOutcome === 'error') throw new Error('Fixture discovery failure')
      if (discoveryOutcome === 'empty') return []
      return (source === 'contacts' ? ['Your Card'] : kind === 'extensions'
        ? ['1Password', 'uBlock Origin']
        : ['Personal', 'Work']
      ).map((name, i) => ({
        id: String(i),
        name,
        source,
        profilePath: `/fixture/${i}`,
        detail: source === 'contacts' ? 'Contacts' : kind === 'extensions' ? 'Personal · Chrome' : source[0].toUpperCase()+source.slice(1),
      }))
    },
    import: async (job) => {
      await importGate
      return { label: job.candidate!.name, count: 24, warnings: [] }
    },
    destinations: () => [
      { id: 'personal', name: 'Personal' },
      { id: 'work', name: 'Work' },
    ],
    chooseFile: async () => '/fixture/Safari Export.zip',
    trash: async () => {},
    openSafari: async () => {},
    exportBookmarks: async () => true,
    refresh: () => {},
  })
  const sections = Object.fromEntries(['general', 'spaces', 'profiles', 'extensions'].map((id) => [id, {
    id, label: id, title: id, toolbarLabel: id, toolbarIcon: 'gearshape', kind: 'rows', rows: [],
  }])) as Record<SettingsSectionId, NativeSettingsPaneSnapshot>
  sections.spaces.kind = 'spaces'
  sections.spaces.spaces = buildSpaceSettingsSnapshot([
    { id: 'imported-work', name: 'Work', profileId: 'personal', color: 'blue', icon: '💼', createdAtMs: 1,
      importOrigin: { browser: 'arc', profileName: 'Personal', profileKey: 'fixture', spaceName: 'Work', importedAt: 1 } },
    { id: 'imported-reading', name: 'Reading', profileId: 'personal', color: 'blue', icon: '📚', createdAtMs: 1,
      importOrigin: { browser: 'arc', profileName: 'Personal', profileKey: 'fixture', spaceName: 'Reading', importedAt: 1 } },
  ], [{ id:'personal',name:'Personal',avatar:'',partition:'persist:fixture',createdAtMs:1 }], undefined, ['⌃1','⌃2'],new Map([['imported-work',23],['imported-reading',8]]))
  sections.profiles.kind = 'profiles'
  sections.profiles.profiles = { items: [{ id: 'personal', name: 'Personal', isDefault: true }, { id: 'work', name: 'Work' }] } as NativeSettingsPaneSnapshot['profiles']
  const dataProfiles = [{ id: 'personal', name: 'Personal', partition: 'persist:personal', avatar: '', createdAtMs: 1 }, { id: 'work', name: 'Work', partition: 'persist:work', avatar: '', createdAtMs: 1 }]
  sections.passwords = buildSavedDataPane('passwords', dataProfiles)
  sections.autofill = buildSavedDataPane('autofill', dataProfiles)
  arrangeSettingsImports(sections, flow)
  panes['passwords-section'] = sections.passwords
  panes['autofill-section'] = sections.autofill
  panes['saved-passwords'] = buildSavedDataLibraryPane({ kind: 'passwords', busy: false, loaded: true, query: '', page: 0, errors: [], items: [
    { id: 'personal:1', profileId: 'personal', profileName: 'Personal', kind: 'password', title: 'example.com', subtitle: 'alex@example.com' },
    { id: 'work:1', profileId: 'work', profileName: 'Work', kind: 'password', title: 'example.org', subtitle: 'alex@work.example' },
  ] })
  panes['saved-autofill'] = buildSavedDataLibraryPane({ kind: 'autofill', busy: false, loaded: true, query: '', page: 0, errors: [], items: [
    { id: 'personal:card', profileId: 'personal', profileName: 'Personal', kind: 'card', title: 'Visa', subtitle: '1111 · 12/2030' },
    { id: 'work:address', profileId: 'work', profileName: 'Work', kind: 'address', title: 'Office', subtitle: 'San Francisco' },
  ] })
  panes['spaces-section'] = sections.spaces
  panes['space-origin-detail'] = sections.spaces
  panes['profiles-section'] = sections.profiles
  panes['profile-detail'] = sections.profiles
  panes['extensions-section'] = sections.extensions
  const capture = (id: string) => {
    panes[id] = flow.snapshot()
    for (const row of panes[id].rows ?? [])
      if (row.id === 'safari-export-guide')
        row.imagePath = resolve(
          'assets/settings/browser-import/safari-export-menu.png',
        )
  }
  capture('home')
  await flow.handle({type:'import-data',operation:'source',kind:'browser',source:'chrome'})
  capture('bring-profile')
  let finishDiscovery!: () => void
  discoveryGate = new Promise((resolve) => { finishDiscovery = resolve })
  const discovering = flow.handle({
    type: 'import-data',
    operation: 'source',
    kind: 'tabs',
    source: 'arc',
  })
  capture('loading-spaces')
  finishDiscovery()
  await discovering
  discoveryGate = undefined
  capture('profiles')
  await flow.handle({ type: 'import-data', operation: 'select', id: '0' })
  capture('unchecked')
  await flow.handle({ type: 'import-data', operation: 'select', id: '0' })
  let finishImport!: () => void
  importGate = new Promise((resolve) => { finishImport = resolve })
  const importing = flow.handle({ type: 'import-data', operation: 'start' })
  capture('importing-spaces')
  finishImport()
  await importing
  importGate = undefined
  capture('complete-spaces')
  // Capture real flow failure, retry and non-retryable partial presentations.
  flow.source = 'dia'
  flow.tasks = [flow.tasks[0]]
  flow.tasks[0].status = 'failed'
  flow.tasks[0].outcome = { label: 'Quentin', count: 0, warnings: ['Couldn’t finish spaces and tabs.'] }
  capture('failed-spaces')
  flow.tasks[0].status = 'partial'
  flow.tasks[0].outcome = { label: 'Quentin', count: 18, warnings: ['Two tabs were unavailable.'], retryable: false }
  capture('partial-spaces')
  await flow.handle({
    type: 'import-data',
    operation: 'source',
    kind: 'extensions',
    source: 'chrome',
  })
  capture('extensions')
  await flow.handle({
    type: 'import-data',
    operation: 'source',
    kind: 'browser',
    source: 'safari',
  })
  capture('safari')
  await flow.handle({ type: 'import-data', operation: 'file' })
  capture('file')
  await flow.handle({ type: 'import-data', operation: 'start' })
  capture('results')
  await flow.handle({
    type: 'import-data',
    operation: 'source',
    kind: 'autofill',
    source: 'contacts',
  })
  capture('contacts')
  discoveryOutcome = 'error'
  await flow.handle({ type: 'import-data', operation: 'source', kind: 'tabs', source: 'arc' })
  capture('discovery-error')
  discoveryOutcome = 'empty'
  await flow.handle({ type: 'import-data', operation: 'source', kind: 'tabs', source: 'arc' })
  capture('discovery-empty')
  writeFileSync(process.argv[2], JSON.stringify(panes))
}
void main()
