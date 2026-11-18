import {
  PASSWORD_CAPABILITY_REASONS, PASSWORD_CONNECTION_STATES, PASSWORD_PROVIDER_IDS,
  PASSWORD_PROVIDER_OPERATIONS, PASSWORD_SETUP_ERRORS, canUsePasswordProviderOperation,
} from '../../../shared/passwords/provider-contracts'
import type {
  PasswordOperationCapability, PasswordProviderAction, PasswordProviderActionResult,
  PasswordProviderCapabilities, PasswordProviderCommand, PasswordProviderId,
  PasswordProviderSnapshot, PasswordSetupError,
} from '../../../shared/passwords/provider-contracts'
import {
  createUnavailablePasswordProviderSnapshot, getDefaultPasswordProviderSnapshots,
} from '../../../shared/passwords/provider-capabilities'
import type {
  NativePasswordProviderAdapter, NativePasswordProviderContext, PasswordProviderBuildIdentity,
} from './native-provider-adapter'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && values.includes(value as T)
const invalidReport = (): never => { throw new Error('invalid-native-report') }

/** Explicit allowlist projection: native errors/extra fields never reach UI. */
function projectReport(
  value: unknown,
  providerId: PasswordProviderId,
  build: PasswordProviderBuildIdentity,
  adapter: NativePasswordProviderAdapter,
): PasswordProviderSnapshot {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.providerId !== providerId
    || !isRecord(value.build) || !isRecord(value.capabilities)) return invalidReport()
  if (build.distribution !== 'signed' || !build.applicationId || !build.buildId
    || value.build.distribution !== 'signed' || value.build.applicationId !== build.applicationId
    || value.build.buildId !== build.buildId || value.build.platform !== build.platform) {
    return createUnavailablePasswordProviderSnapshot(providerId, 'build-not-verified')
  }
  const { installation, ownership, connection } = value
  if (!isOneOf(['unknown', 'absent', 'app-only', 'extension-only', 'installed', 'removed'], installation)
    || !isOneOf(['canonical-library', 'profile-stores', 'external-vault', 'unavailable'], ownership)
    || !isOneOf(PASSWORD_CONNECTION_STATES, connection)
    || ['connecting', 'unlocking', 'disconnecting', 'failed'].includes(connection)
    || (providerId !== 'radius' && ownership !== 'external-vault')
    || (providerId === 'radius' && ownership === 'external-vault')) return invalidReport()
  const capabilities = {} as Record<string, PasswordOperationCapability>
  for (const operation of PASSWORD_PROVIDER_OPERATIONS) {
    const capability = value.capabilities[operation]
    if (capability === undefined) {
      capabilities[operation] = { status: 'unverified', reason: 'not-verified' }
    } else if (isRecord(capability) && capability.status === 'supported' && capability.reason === 'native-verified') {
      capabilities[operation] = { status: 'supported', reason: 'native-verified' }
    } else if (isRecord(capability) && isOneOf(['unavailable', 'unverified'], capability.status)
      && isOneOf(PASSWORD_CAPABILITY_REASONS, capability.reason)) {
      capabilities[operation] = { status: capability.status, reason: capability.reason }
    } else return invalidReport()
    if (['connect', 'unlock', 'disconnect'].includes(operation)
      && typeof adapter.commands[operation as PasswordProviderCommand] !== 'function') {
      capabilities[operation] = { status: 'unavailable', reason: 'operation-not-supported' }
    }
    if (providerId === 'radius' && ownership !== 'canonical-library' && operation !== 'detect') {
      capabilities[operation] = { status: 'unavailable', reason: 'canonical-library-unavailable' }
    }
    if (providerId !== 'radius' && ['unknown', 'absent', 'removed'].includes(installation)
      && operation !== 'detect' && operation !== 'install') {
      capabilities[operation] = { status: 'unavailable', reason: installation === 'removed' ? 'provider-removed' : 'installation-required' }
    }
  }
  capabilities['agent-use'] = { status: 'unavailable', reason: 'agent-security-gate' }
  if (['connected-ready', 'connected-locked', 'needs-user-authentication', 'approval-pending'].includes(connection)
    && ((providerId === 'radius' && ownership !== 'canonical-library')
      || (providerId !== 'radius' && ['unknown', 'absent', 'removed'].includes(installation)))) return invalidReport()
  if ((installation === 'removed' && connection !== 'removed')
    || (installation === 'absent' && connection !== 'absent' && connection !== 'unsupported')) return invalidReport()
  return {
    schemaVersion: 1, providerId, revision: 0, verification: 'native-verified',
    installation, ownership, connection, capabilities: capabilities as PasswordProviderCapabilities,
    pending: null, reconciliationRequired: false, error: null,
  }
}

type Interruption = Extract<PasswordProviderActionResult, { outcome: 'cancelled' | 'superseded' | 'disposed' }>
interface PendingOperation {
  id: number
  action: PasswordProviderAction
  controller: AbortController
  interrupt: (result: Interruption) => void
}

/** Pure orchestration, no Electron/OS dependencies and no built-in adapters.
 * Construct per owning Settings/NUX lifetime; dispose on owner destruction.
 * Never expose the instance as an unrestricted renderer/agent RPC service.
 * All snapshots are defensive copies. Subscriptions contain metadata only.
 */
export class PasswordProviderRegistry {
  private readonly adapters = new Map<PasswordProviderId, NativePasswordProviderAdapter>()
  private readonly states = new Map(getDefaultPasswordProviderSnapshots().map(snapshot => [snapshot.providerId, snapshot]))
  private readonly pending = new Map<PasswordProviderId, PendingOperation>()
  private readonly listeners = new Set<() => void>()
  private readonly build: PasswordProviderBuildIdentity
  private nextOperationId = 0
  private disposed = false
  private notificationScheduled = false

  constructor(build: PasswordProviderBuildIdentity, adapters: readonly NativePasswordProviderAdapter[] = []) {
    this.build = { ...build }
    for (const adapter of adapters) {
      if (!PASSWORD_PROVIDER_IDS.includes(adapter.providerId) || this.adapters.has(adapter.providerId)) {
        throw new Error('invalid-password-provider-registration')
      }
      this.adapters.set(adapter.providerId, adapter)
    }
  }

  getSnapshot(providerId: PasswordProviderId): PasswordProviderSnapshot {
    const snapshot = this.states.get(providerId)
    if (!snapshot) throw new Error('unknown-password-provider')
    return structuredClone(snapshot)
  }

  getSnapshots(): readonly PasswordProviderSnapshot[] {
    return PASSWORD_PROVIDER_IDS.map(providerId => this.getSnapshot(providerId))
  }

  subscribe(listener: () => void): () => void {
    if (this.disposed) return () => {}
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(providerId: PasswordProviderId, snapshot: PasswordProviderSnapshot): void {
    this.states.set(providerId, { ...snapshot, revision: this.getSnapshot(providerId).revision + 1 })
    if (this.notificationScheduled) return
    this.notificationScheduled = true
    // Coalesce metadata updates and keep UI callbacks out of state transitions.
    queueMicrotask(() => {
      this.notificationScheduled = false
      for (const listener of [...this.listeners]) {
        try { listener() } catch { /* Presentation failure cannot change operation outcome. */ }
      }
    })
  }

  /** Non-interactive refresh; a newer refresh supersedes all earlier callbacks. */
  refresh(providerId: PasswordProviderId): Promise<PasswordProviderActionResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'rejected', reason: 'disposed' })
    this.interrupt(providerId, 'superseded')
    return this.run(providerId, 'refresh')
  }

  request(providerId: PasswordProviderId, command: PasswordProviderCommand): Promise<PasswordProviderActionResult> {
    if (this.disposed) return Promise.resolve({ outcome: 'rejected', reason: 'disposed' })
    if (!isOneOf(['connect', 'unlock', 'disconnect'], command)) return Promise.resolve({ outcome: 'rejected', reason: 'invalid-state' })
    const snapshot = this.getSnapshot(providerId)
    if (snapshot.pending) return Promise.resolve({ outcome: 'rejected', reason: 'busy' })
    if (snapshot.reconciliationRequired) return Promise.resolve({ outcome: 'rejected', reason: 'refresh-required' })
    const capability = snapshot.capabilities[command]
    if (capability.status !== 'supported') return Promise.resolve({ outcome: 'rejected', reason: capability.reason })
    if (!canUsePasswordProviderOperation(snapshot, command)) return Promise.resolve({ outcome: 'rejected', reason: 'invalid-state' })
    return this.run(providerId, command)
  }

  cancel(providerId: PasswordProviderId): boolean { return this.interrupt(providerId, 'cancelled') }

  /** Call on native install/remove/update/lock/policy notifications. This disables
   * stale capabilities immediately; explicit refresh reconciles without auth.
   */
  invalidate(providerId: PasswordProviderId): void {
    if (this.disposed) return
    this.interrupt(providerId, 'superseded')
    this.publish(providerId, {
      ...createUnavailablePasswordProviderSnapshot(providerId, 'not-verified'), reconciliationRequired: true,
    })
  }

  dispose(): void {
    this.disposed = true
    this.listeners.clear()
    for (const providerId of this.pending.keys()) this.interrupt(providerId, 'disposed')
    // An ownerless registry must not retain usable connection/capability claims.
    for (const providerId of PASSWORD_PROVIDER_IDS) this.states.set(providerId, {
      ...createUnavailablePasswordProviderSnapshot(providerId), reconciliationRequired: true,
    })
  }

  private interrupt(providerId: PasswordProviderId, outcome: Interruption['outcome']): boolean {
    const pending = this.pending.get(providerId)
    if (!pending) return false
    this.pending.delete(providerId) // invalidate before synchronous abort callbacks
    pending.interrupt({ outcome, operationId: pending.id })
    pending.controller.abort()
    this.publish(providerId, {
      ...this.getSnapshot(providerId), connection: 'cancelled', pending: null,
      reconciliationRequired: true, error: null,
    })
    return true
  }

  private async run(providerId: PasswordProviderId, action: PasswordProviderAction): Promise<PasswordProviderActionResult> {
    const adapter = this.adapters.get(providerId)
    if (!adapter) return { outcome: 'rejected', reason: 'native-adapter-missing' }
    const id = ++this.nextOperationId
    let interrupt: PendingOperation['interrupt'] = () => {}
    const interrupted = new Promise<Interruption>(resolve => { interrupt = resolve })
    const controller = new AbortController()
    const pending = { id, action, controller, interrupt }
    this.pending.set(providerId, pending)
    const previous = this.getSnapshot(providerId)
    this.publish(providerId, {
      ...previous, pending: { operationId: id, action }, error: null,
      connection: action === 'connect' ? 'connecting' : action === 'unlock' ? 'unlocking' : action === 'disconnect' ? 'disconnecting' : previous.connection,
    })
    const isCurrent = () => this.pending.get(providerId) === pending && !this.disposed
    const context: NativePasswordProviderContext = { providerId, operationId: id, signal: controller.signal }
    const work = async (): Promise<PasswordProviderActionResult> => {
      if (!isCurrent()) return interrupted
      let failure: PasswordSetupError = 'native-service-unavailable'
      try {
        let report: unknown
        if (action === 'refresh') report = await adapter.probe(context)
        else {
          const command = adapter.commands[action]
          if (!command) return invalidReport()
          const result: unknown = await command(context, state => {
            if (isCurrent() && action !== 'disconnect'
              && isOneOf(['approval-pending', 'needs-user-authentication'], state)) {
              this.publish(providerId, { ...this.getSnapshot(providerId), connection: state })
            }
          })
          if (!isCurrent()) return interrupted
          failure = 'invalid-native-report'
          if (!isRecord(result)) return invalidReport()
          if (result.outcome === 'cancelled') {
            this.interrupt(providerId, 'cancelled')
            return interrupted
          }
          if (result.outcome === 'failed') {
            failure = isOneOf(PASSWORD_SETUP_ERRORS, result.error) ? result.error : 'invalid-native-report'
            throw new Error('native-command-failed')
          }
          if (result.outcome !== 'completed') return invalidReport()
          report = result.report
        }
        if (!isCurrent()) return interrupted
        // Projection failures are closed errors, never an engine exception string.
        failure = 'invalid-native-report'
        const projected = projectReport(report, providerId, this.build, adapter)
        if (action !== 'refresh' && (projected.verification !== 'native-verified'
          || !(action === 'connect' ? ['connected-ready', 'connected-locked', 'needs-user-authentication', 'approval-pending']
            : action === 'unlock' ? ['connected-ready'] : ['disconnected', 'removed', 'absent']).includes(projected.connection))) return invalidReport()
        this.pending.delete(providerId)
        this.publish(providerId, projected)
        return { outcome: 'completed', operationId: id, snapshot: this.getSnapshot(providerId) }
      } catch {
        if (!isCurrent()) return interrupted
        this.pending.delete(providerId)
        this.publish(providerId, {
          ...createUnavailablePasswordProviderSnapshot(providerId, 'native-service-unavailable'),
          connection: 'failed', error: failure, reconciliationRequired: true,
        })
        return { outcome: 'failed', operationId: id, error: failure }
      }
    }
    return Promise.race([work(), interrupted])
  }
}
