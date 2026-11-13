// Test seam for application registry and telemetry; native Session is not mocked.
export const fixtureProfile = { id: 'import-fixture', partition: 'persist:import-fixture' }
export const failures: unknown[] = []
export const getProfileRegistry = () => ({
  getDefaultProfileId: () => fixtureProfile.id,
  getProfile: (id: string) => id === fixtureProfile.id ? fixtureProfile : undefined,
})
export const withSentryMain = (run: (sentry: { captureMessage: (...args: unknown[]) => void }) => void) =>
  run({ captureMessage: (...args) => { failures.push(args) } })
