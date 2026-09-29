import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '../../../src/shared/agent-runtime/agent-host-contracts.ts'
import type { AgentPageCdp } from '../../../src/main/features/browser-harness/session/agent-page.ts'

export class FakeWebContents extends EventEmitter {
  readonly id: number
  url: string
  title: string
  backgroundThrottling: boolean | null = null
  loadUrlImpl: (url: string) => Promise<void>
  private destroyed = false

  constructor(id: number, url = 'about:blank', title = '') {
    super()
    this.id = id
    this.url = url
    this.title = title
    this.loadUrlImpl = async (next: string) => {
      this.url = next
    }
  }

  getURL(): string {
    return this.url
  }

  getTitle(): string {
    return this.title
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  async loadURL(url: string): Promise<void> {
    await this.loadUrlImpl(url)
  }

  setBackgroundThrottling(value: boolean): void {
    this.backgroundThrottling = value
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }

  asWebContents(): WebContents {
    return this as unknown as WebContents
  }
}

export class FakeCdp implements AgentPageCdp {
  readonly sent: Array<{ method: string; params: Record<string, unknown> }> = []
  evaluatePageFunctionImpl: (
    source: string | ((...args: never[]) => unknown),
    args?: unknown[],
    options?: { world?: 'main' | 'isolated'; readonly?: boolean },
  ) => Promise<unknown> = async () => 'about:blank'
  waitForLoadStateImpl: (state?: 'load' | 'domcontentloaded', timeoutMs?: number) => Promise<void> =
    async () => undefined
  detached = 0

  async sendJson(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    this.sent.push({ method, params })
    return {}
  }

  /** Recorded like the raw CDP call so existing `sent` assertions keep working. */
  inputScales: number[] = []

  async applyViewportEmulation(params: Record<string, unknown>, inputScale = 1): Promise<void> {
    this.sent.push({ method: 'Emulation.setDeviceMetricsOverride', params })
    this.inputScales.push(inputScale)
  }

  async clearViewportEmulation(): Promise<void> {
    this.sent.push({ method: 'Emulation.clearDeviceMetricsOverride', params: {} })
    this.inputScales.push(1)
  }

  async evaluatePageFunction(
    source: string | ((...args: never[]) => unknown),
    args?: unknown[],
    options?: { world?: 'main' | 'isolated'; readonly?: boolean },
  ): Promise<unknown> {
    return this.evaluatePageFunctionImpl(source, args, options)
  }

  async waitForLoadState(state?: 'load' | 'domcontentloaded', timeoutMs?: number): Promise<void> {
    await this.waitForLoadStateImpl(state, timeoutMs)
  }

  async detach(): Promise<void> {
    this.detached += 1
  }
}

export function loadError(errno: number, code: string, url: string): Error {
  const error = new Error(`${code} (${errno}) loading '${url}'`) as Error & {
    errno: number
    code: string
    url: string
  }
  error.errno = errno
  error.code = code
  error.url = url
  return error
}

export function makeHarnessContext(overrides: {
  scopeId?: string
  conversationId?: string
  sessionId?: string
  profileId?: string | null
  browserTabId?: number
  currentBrowserTab?: { tabId: string; title: string; url: string; browserTabId?: string }
  browserUrl?: string
  turnId?: string
} = {}): RadiusAgentHostBrowserHarnessContext {
  return {
    identity: {
      browserTabId: overrides.browserTabId ?? 1,
      conversationId: overrides.conversationId ?? 'conv-1',
      sessionId: overrides.sessionId ?? 'sess-1',
      scopeId: overrides.scopeId ?? 'scope-1',
      profileId: overrides.profileId ?? null,
      persistenceRootPath: '/tmp/profile',
    },
    currentBrowserTab: overrides.currentBrowserTab,
    ...(overrides.browserUrl !== undefined ? { browserUrl: overrides.browserUrl } : {}),
    openBrowserTabs: overrides.currentBrowserTab ? [overrides.currentBrowserTab] : [],
    controlLease: {
      requestId: 'req-1',
      turnId: overrides.turnId ?? 'turn-1',
      token: 'token-1',
    },
  } as RadiusAgentHostBrowserHarnessContext
}
