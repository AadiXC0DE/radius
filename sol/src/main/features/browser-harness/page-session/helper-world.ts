import type { CdpTransport } from './cdp-transport.ts'
import {
  isStaleContextError,
  numberFrom,
  parseCdpResult,
  type RuntimeEvaluationResult,
} from './cdp-utils.ts'
import {
  HELPER_FACTORY_SOURCE,
  HELPER_INSTALL_SOURCE,
  SOL_HELPER_KEY,
  SOL_WORLD_NAME,
} from './helper-source.ts'

export type EvaluateWorld = 'main' | 'isolated'

function serializeEvaluationArgs(args: unknown[], context: string): string {
  try {
    const serialized = JSON.stringify(args)
    if (serialized !== undefined) return serialized
  } catch (error) {
    throw new Error(
      `${context} arguments must be JSON-serializable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
  throw new Error(`${context} arguments must be JSON-serializable.`)
}

/**
 * Owns everything related to the SolBrowserHarness helper script: installing
 * the page-load hook, creating the isolated world, calling helper methods,
 * and recovering from stale execution contexts. It piggybacks on a
 * `CdpTransport` for raw protocol access.
 */
export class HelperWorld {
  private helperRegistered = false
  private mainWorldContextId: number | null = null
  private readonly transport: CdpTransport

  constructor(transport: CdpTransport) {
    this.transport = transport
  }

  /**
   * Hook signature for `CdpTransport.onMainFrameReset` and
   * `onMainExecutionContextDestroyed`. Clears the cached isolated-world id so
   * the next call re-creates it against the new document.
   */
  onMainFrameReset(): void {
    this.mainWorldContextId = null
  }

  onMainExecutionContextDestroyed(): void {
    this.mainWorldContextId = null
  }

  onDetach(): void {
    this.helperRegistered = false
    this.mainWorldContextId = null
  }

  /**
   * Installs the helper bootstrap script into every navigation of the target.
   * Some Electron/Chrome versions reject `runImmediately: true`; the retry
   * pattern is centralized here so callers don't repeat it.
   */
  async ensureHelperInstalled(sessionId?: string): Promise<void> {
    await this.transport.attach()
    if (this.helperRegistered && sessionId === undefined) return
    let result = await this.transport.sendBestEffort('Page.addScriptToEvaluateOnNewDocument', {
      source: HELPER_INSTALL_SOURCE,
      worldName: SOL_WORLD_NAME,
      runImmediately: true,
    }, sessionId)
    if (!Object.keys(result).length) {
      result = await this.transport.sendBestEffort('Page.addScriptToEvaluateOnNewDocument', {
        source: HELPER_INSTALL_SOURCE,
        worldName: SOL_WORLD_NAME,
      }, sessionId)
    }
    if (sessionId === undefined) this.helperRegistered = true
  }

  async ensureMainWorldContext(): Promise<number> {
    await this.ensureHelperInstalled()
    if (this.mainWorldContextId !== null) return this.mainWorldContextId
    const frameId = await this.transport.getMainFrameId()
    const result = await this.transport.sendJson('Page.createIsolatedWorld', {
      frameId,
      worldName: SOL_WORLD_NAME,
    })
    const contextId = numberFrom(result.executionContextId)
    if (contextId === null) {
      throw new Error('BrowserPageSession could not create an isolated world.')
    }
    this.mainWorldContextId = contextId
    await this.evaluate(HELPER_INSTALL_SOURCE, { world: 'isolated' })
    return contextId
  }

  /**
   * Runs an expression in the requested world. Main-world evaluation does not
   * require the helper bootstrap; isolated-world evaluation does, and uses
   * the cached context id.
   */
  async evaluate(expression: string, { world }: { world: EvaluateWorld }): Promise<unknown> {
    const params: Record<string, unknown> = {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }
    if (world === 'isolated') {
      params.contextId = await this.ensureMainWorldContext()
    }
    const result = parseCdpResult(await this.transport.send('Runtime.evaluate', params)) as RuntimeEvaluationResult
    if (result.exceptionDetails) {
      throw new Error(`Runtime.evaluate failed: ${JSON.stringify(result.exceptionDetails)}`)
    }
    return result.result?.value
  }

  /**
   * Convenience for "run this function in the page" similar to
   * Playwright's `page.evaluate`. The function is stringified and called with
   * the provided positional arguments.
   */
  async evaluatePageFunction(
    source: string | ((...args: unknown[]) => unknown),
    args: unknown[] = [],
  ): Promise<unknown> {
    const serializedArgs = serializeEvaluationArgs(args, 'Page evaluate')
    const sourceText = typeof source === 'function'
      ? `(${source.toString()})(...${serializedArgs})`
      : String(source)
    return this.evaluate(sourceText, { world: 'main' })
  }

  /**
   * Invokes one of the helper methods registered by `helper-source.ts` in the
   * isolated world, retrying once if the previous context was destroyed
   * (typically after a navigation that races with the call).
   */
  async callHelper(method: string, args: unknown[]): Promise<unknown> {
    const serializedArgs = serializeEvaluationArgs(args, `Helper ${method}`)
    const expression = `
      (async () => {
        const root = globalThis;
        const helper = root.${SOL_HELPER_KEY} || (root.${SOL_HELPER_KEY} = (${HELPER_FACTORY_SOURCE})());
        return await helper[${JSON.stringify(method)}](...${serializedArgs});
      })()
    `
    try {
      return await this.evaluate(expression, { world: 'isolated' })
    } catch (error) {
      if (!isStaleContextError(error)) throw error
      this.transport.invalidateMainFrameId()
      this.mainWorldContextId = null
      return this.evaluate(expression, { world: 'isolated' })
    }
  }
}

export type { LifecycleState } from './cdp-transport.ts'
