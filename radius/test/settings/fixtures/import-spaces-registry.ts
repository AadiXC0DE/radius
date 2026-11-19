import { join } from 'node:path'
export const fixtureProfile = { id: 'space-import-fixture', name: 'Existing Profile', avatar: '', createdAtMs: 1,
  partition: 'persist:space-import-fixture', importedFromBrowser: 'dia',
  importedFrom: join(process.env.RADIUS_IMPORT_SESSION_FIXTURE_DATA!, 'source/Default') }
export const failures: unknown[] = []
export const getProfileRegistry = () => ({
  listProfiles: () => [fixtureProfile],
  getDefaultProfileId: () => fixtureProfile.id,
  getProfile: (id: string) => id === fixtureProfile.id ? fixtureProfile : undefined,
})
export const runBrowserImport = () => { throw new Error('The existing imported profile must be reused') }
export const withSentryMain = (run: (sentry: { captureMessage: (...args: unknown[]) => void }) => void) =>
  run({ captureMessage: (...args) => { failures.push(args) } })
