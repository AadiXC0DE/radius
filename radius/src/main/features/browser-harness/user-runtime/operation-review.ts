import { beginBrowserAction, beginBrowserOperationMetric, recordBrowserApiError } from '../telemetry/scope.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isActionReceipt, isPageObservationReceipt } from './after-action.ts'
import { isCompletedPartialAction } from './partial-cell.ts'
import { runWithBrowserOperation } from '../page-session/operation-scope.ts'

// Reviewer-only receipts at the public API boundary. This deliberately does
// not claim to trace every DOM getter or prove an action's resulting state.
// Capture values here, before user code discards/interprets them. No browser
// round trips; returned data and errors keep their original semantics.
/**
 * Copy own function-valued properties (the verb lists findLinks/search attach
 * to arrays and pending promises) from `from` onto `to`, so a wrapper that
 * rebuilds the value does not strip them.
 */
function preserveOwnFunctionProps<T extends object>(from: object, to: T): T {
  for (const key of Object.getOwnPropertyNames(from)) {
    if (key === 'length' || /^\d+$/.test(key)) continue
    const value = (from as Record<string, unknown>)[key]
    if (typeof value === 'function' && !(key in (to as Record<string, unknown>))) (to as Record<string, unknown>)[key] = value
  }
  return to
}

export type ReviewValue = { value: unknown; complete: boolean; omissions: string[] }
export type OperationReceipt = {
  id: number
  method: string
  startedAtMs: number
  completedAtMs?: number
  url?: string
  status: 'pending' | 'returned' | 'threw'
  args: ReviewValue
  result?: ReviewValue
  error?: string
  inputDispatch?: { count: number; lastMethod: string }
}

type ReviewContext = {
  start: (method: string, args: unknown[]) => OperationReceipt | null
  dispatch: (entry: OperationReceipt | null, method: string) => void
  finish: (entry: OperationReceipt | null, value: unknown, failed?: boolean) => void
  wrap: <T>(value: T, path?: string) => T
}
const activeReview = new AsyncLocalStorage<ReviewContext>()
const originals = new WeakMap<object, object>()

export function createOperationReview(getUrl: () => string, limits = { calls: 300, chars: 2_000_000 }) {
  const operations: OperationReceipt[] = []
  let dropped = 0
  let remaining = limits.chars
  // Calls still in flight, kept apart from the capped receipt history so a
  // slow call evicted from `operations` is still known to be pending.
  const inFlight = new Set<OperationReceipt>()
  let sequence = 0
  let closed = false
  const progress = {
    lastActionId: -1, lastObservationId: -1, completedActionCount: 0,
    recentActions: [] as OperationReceipt[], lastFailure: undefined as OperationReceipt | undefined,
  }
  const cache = new WeakMap<object, unknown>()

  function capture(input: unknown): ReviewValue {
    const omissions = new Set<string>()
    const seen = new WeakSet<object>()
    let nodes = 0
    const visit = (value: unknown, depth: number): unknown => {
      if (remaining <= 0) { omissions.add('Cell evidence size limit'); return '[not captured: size limit]' }
      if (++nodes > 20_000 || depth > 20) { omissions.add('Value structure limit'); return '[not captured: structure limit]' }
      if (typeof value === 'string') {
        const text = value.slice(0, remaining)
        remaining -= text.length
        if (text.length < value.length) omissions.add('Cell evidence size limit')
        return text
      }
      if (typeof value === 'function') return visit(Function.prototype.toString.call(value), depth + 1)
      if (typeof value === 'bigint') return { type: 'bigint', value: String(value) }
      if (value === undefined) return { type: 'undefined' }
      if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { type: 'number', value: Object.is(value, -0) ? '-0' : String(value) }
      if (value === null || typeof value !== 'object') return value
      const original = originals.get(value) ?? value
      if (seen.has(original)) { omissions.add('Repeated or circular object'); return '[repeated object]' }
      seen.add(original)
      const descriptor = Object.getOwnPropertyDescriptor(original, '__descriptor')
      if (descriptor && 'value' in descriptor) return { locator: visit(descriptor.value, depth + 1) }
      if (original instanceof Error) return { name: original.name, message: original.message }
      const out: Record<string, unknown> = {}
      const descriptors = Object.getOwnPropertyDescriptors(original)
      for (const [key, prop] of Object.entries(descriptors)) {
        if (!prop.enumerable) continue
        if (!('value' in prop)) { omissions.add('Accessor not evaluated'); out[key] = '[accessor]'; continue }
        if ((key === 'data' || key === 'base64') && typeof prop.value === 'string' && ('mimeType' in descriptors || key === 'base64')) {
          omissions.add('Image bytes omitted; inspect the captured screenshot')
          out[key] = '[image bytes omitted]'
        } else out[key] = visit(prop.value, depth + 1)
        if (remaining <= 0 || nodes > 20_000) break
      }
      return Array.isArray(original) ? Object.values(out) : out
    }
    let value: unknown
    try { value = visit(input, 0) } catch { omissions.add('Value could not be serialized'); value = '[not captured: serialization failed]' }
    return { value, complete: omissions.size === 0, omissions: [...omissions] }
  }

  const hasMethods = (value: unknown): value is object => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    return Object.values(Object.getOwnPropertyDescriptors(value)).some((d) => 'value' in d && typeof d.value === 'function')
  }
  const isNamespace = (value: unknown): value is object => hasMethods(value) || Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.values(Object.getOwnPropertyDescriptors(value)).some((d) => 'value' in d && hasMethods(d.value)))
  const start = (method: string, args: unknown[]): OperationReceipt | null => {
    if (closed) return null
    if (operations.length >= Math.max(1, limits.calls)) { operations.shift(); dropped += 1 }
    let url: string | undefined
    try { url = getUrl() } catch { /* tab may have closed */ }
    const entry: OperationReceipt = { id: ++sequence, method, startedAtMs: Date.now(), url, status: 'pending', args: capture(args) }
    operations.push(entry)
    inFlight.add(entry)
    return entry
  }
  const finish = (entry: OperationReceipt | null, value: unknown, failed = false) => {
    if (!entry || closed) return
    inFlight.delete(entry)
    entry.completedAtMs = Date.now()
    entry.status = failed ? 'threw' : 'returned'
    if (failed) entry.error = value instanceof Error ? value.message : String(value)
    else entry.result = capture(value)
    if (isActionReceipt(entry.method) || (entry.inputDispatch?.count ?? 0) > 0) {
      progress.lastActionId = Math.max(progress.lastActionId, entry.id)
    } else if (!failed && isPageObservationReceipt(entry.method)) {
      progress.lastObservationId = Math.max(progress.lastObservationId, entry.id)
    }
    if (isCompletedPartialAction(entry)) {
      progress.completedActionCount += 1
      progress.recentActions.push(entry)
      if (progress.recentActions.length > 20) progress.recentActions.shift()
    }
    if (failed) progress.lastFailure = entry
  }
  const dispatch = (entry: OperationReceipt | null, method: string) => {
    if (entry && !closed) {
      entry.inputDispatch = { count: (entry.inputDispatch?.count ?? 0) + 1, lastMethod: method }
      progress.lastActionId = Math.max(progress.lastActionId, entry.id)
    }
  }
  function wrap<T>(value: T, path = ''): T {
    if (!value || typeof value !== 'object') return value
    if (cache.has(value)) return cache.get(value) as T
    const proxy = new Proxy(value, {
      get(target, key) {
        const member = Reflect.get(target, key, target)
        // Preserve Proxy invariants and avoid instrumenting data/locator metadata.
        const own = Reflect.getOwnPropertyDescriptor(target, key)
        if (own && !own.configurable && 'value' in own && !own.writable) return member
        if (typeof key !== 'string' || key.startsWith('__') || key === 'then') return member
        const method = path ? `${path}.${key}` : key
        if (typeof member !== 'function') return isNamespace(member) ? wrap(member, method) : member
        return (...args: unknown[]) => {
          // Locators can persist in the VM between cells. Attribute their next
          // call to the invoking cell, rather than the cell that built them.
          const current = activeReview.getStore() ?? { start, finish, dispatch, wrap }
          const rawArgs = args.map((arg) => arg && typeof arg === 'object' ? originals.get(arg) ?? arg : arg)
          const entry = current.start(method, args)
          // Key is the API verb, never the path containing locator arguments.
          const finishAction = isActionReceipt(key) ? beginBrowserAction() : undefined
          let finishOperation: ((failed: boolean) => void) | undefined
          const finishMetric = (failed: boolean) => {
            finishOperation ??= beginBrowserOperationMetric()
            finishOperation(failed)
            finishAction?.(failed)
          }
          const noteApiError = (error: unknown) => {
            if (/^(?:tab|browser|page|cdp|radiuswright|playwright)(?:[.(]|$)/.test(method)) recordBrowserApiError(error)
          }
          try {
            const result = runWithBrowserOperation({
              assertActive: () => {},
              onDispatch: method => current.dispatch(entry, method),
            }, () => Reflect.apply(member, target, rawArgs))
            if (hasMethods(result) && !(result instanceof Promise)) {
              // Pure locator/facade construction: include its selector in the
              // eventual method path, but do not fill the timeline with builders.
              if (entry) {
                inFlight.delete(entry)
                entry.status = 'returned'
                entry.result = { value: '[API handle; see subsequent calls]', complete: true, omissions: [] }
              }
              const label = args.length ? `(${JSON.stringify(entry?.args.value ?? []).slice(0, 200)})` : '()'
              return current.wrap(result, method + label)
            }
            finishOperation = beginBrowserOperationMetric()
            if (result && typeof result.then === 'function') {
              const wrapped = result.then((returned: unknown) => {
                finishMetric(Boolean(returned && typeof returned === 'object' && Object.getOwnPropertyDescriptor(returned, 'ok')?.value === false))
                current.finish(entry, returned)
                if (Array.isArray(returned)) {
                  // Keep the verbs findLinks/search attach to their result
                  // arrays (count/all/first/last/nth); a bare map() drops them.
                  return preserveOwnFunctionProps(returned, returned.map((item, index) => hasMethods(item) ? current.wrap(item, `${method}()[${index}]`) : item))
                }
                return hasMethods(returned) ? current.wrap(returned, method + '()') : returned
              }, (error: unknown) => { finishMetric(true); noteApiError(error); current.finish(entry, error, true); throw error })
              // Lazy verb lists (`findLinks(...).all()` without awaiting first) are
              // promises with methods attached; re-attach them to the wrapped promise.
              return preserveOwnFunctionProps(result, wrapped)
            }
            finishMetric(Boolean(result && typeof result === 'object' && Object.getOwnPropertyDescriptor(result, 'ok')?.value === false))
            current.finish(entry, result)
            return result
          } catch (error) { finishMetric(true); noteApiError(error); current.finish(entry, error, true); throw error }
        }
      },
    })
    cache.set(value, proxy)
    originals.set(proxy, value)
    return proxy as T
  }
  return {
    wrap,
    run<T>(fn: () => T): T { return activeReview.run({ start, finish, dispatch, wrap }, fn) },
    close() { closed = true; inFlight.clear() },
    pendingOperations(): OperationReceipt[] { return [...inFlight] },
    snapshot() {
      return { version: 1, scope: 'public browser API calls; script internals are partial', operations: [...operations], dropped, progress: { ...progress, recentActions: [...progress.recentActions] }, complete: dropped === 0 && operations.every((op) => op.status !== 'pending' && op.args.complete && (op.result?.complete ?? true)) }
    },
  }
}
