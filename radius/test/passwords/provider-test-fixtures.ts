// Synthetic unit fixtures only. No native provider is loaded or proven by these tests.
import type {
  NativePasswordProviderAdapter, NativePasswordProviderReport, PasswordProviderBuildIdentity,
} from '../../src/main/features/passwords/native-provider-adapter.ts'
import type { PasswordProviderId } from '../../src/shared/passwords/provider-contracts.ts'

export const build: PasswordProviderBuildIdentity = {
  applicationId: 'test.invalid.radius', buildId: 'synthetic-build', platform: 'darwin', distribution: 'signed',
}

export function report(providerId: PasswordProviderId = 'bitwarden', overrides: Partial<NativePasswordProviderReport> = {}): NativePasswordProviderReport {
  return {
    schemaVersion: 1, providerId, build, installation: 'installed',
    ownership: providerId === 'radius' ? 'canonical-library' : 'external-vault', connection: 'disconnected',
    capabilities: {
      detect: { status: 'supported', reason: 'native-verified' },
      connect: { status: 'supported', reason: 'native-verified' },
      unlock: { status: 'supported', reason: 'native-verified' },
      disconnect: { status: 'supported', reason: 'native-verified' },
      save: { status: 'supported', reason: 'native-verified' },
      import: { status: 'supported', reason: 'native-verified' },
    },
    ...overrides,
  }
}

export function fixtureAdapter(providerId: PasswordProviderId = 'bitwarden', overrides: Partial<NativePasswordProviderAdapter> = {}): NativePasswordProviderAdapter {
  return {
    providerId, probe: async () => report(providerId),
    commands: {
      connect: async () => ({ outcome: 'completed', report: report(providerId, { connection: 'connected-locked' }) }),
      unlock: async () => ({ outcome: 'completed', report: report(providerId, { connection: 'connected-ready' }) }),
      disconnect: async () => ({ outcome: 'completed', report: report(providerId, { connection: 'disconnected' }) }),
    },
    ...overrides,
  }
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, resolve, reject }
}

export const drain = () => new Promise<void>(resolve => setImmediate(resolve))
