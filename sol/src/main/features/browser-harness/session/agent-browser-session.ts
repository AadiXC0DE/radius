import type { WebContents } from 'electron'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import type { AgentPage, AgentPagePresentation } from './agent-page.ts'
import { isChatSurfaceUrl } from './chat-surface-url.ts'

export type AgentBrowserSessionDisposeReason =
  | 'conversation-closed'
  | 'conversation-deleted'
  | 'idle'
  | 'quit'

export type CreateOwnedPageOptions = {
  url?: string
  presentation?: AgentPagePresentation
}

/**
 * Production wiring lives in `session/index.ts`; tests inject fakes. The
 * session itself stays free of Electron value imports so it can be driven
 * behaviorally under `tsx --test`.
 */
export type AgentBrowserSessionDeps = {
  /**
   * Main-owned page creation (page factory). Receives the triggering call's
   * context so the factory can use the live turn's renderer transport.
   */
  createOwnedPage(
    options: CreateOwnedPageOptions,
    context: SolAgentHostBrowserHarnessContext | undefined,
  ): Promise<AgentPage>
  /** Wrap an existing (user) WebContents as a borrowed page. */
  wrapBorrowedPage(wc: WebContents): AgentPage
  /** Live, non-destroyed WebContents lookup by id. */
  findWebContentsById(id: number): WebContents | null
  /**
   * Release a renderer-managed page: restore claimed-tab group membership, or
   * close/hand-over an owned tab. Must tolerate already-destroyed pages and a
   * missing context (session disposal runs after the turn's lease is gone).
   */
  releaseRendererPage(
    page: AgentPage,
    options: { closeOwned: boolean },
    context?: SolAgentHostBrowserHarnessContext,
  ): Promise<void>
}

function parseWebContentsId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

/**
 * One conversation's browser working set. `activePage` is THE target identity
 * for every browser tool call — there is no per-call resolution, no cache, and
 * nothing is cleared at turn end. Identity changes only when the agent claims
 * a different tab, the page is destroyed (self-heal: unbind, next call
 * re-seeds), or the session is disposed.
 */
export class AgentBrowserSession {
  readonly key: string
  activePage: AgentPage | null = null
  readonly pages = new Map<number, AgentPage>()
  lastUsedAt: number

  private readonly deps: AgentBrowserSessionDeps
  private disposed = false

  constructor(key: string, deps: AgentBrowserSessionDeps) {
    this.key = key
    this.deps = deps
    this.lastUsedAt = Date.now()
  }

  isDisposed(): boolean {
    return this.disposed
  }

  touch(): void {
    this.lastUsedAt = Date.now()
  }

  /**
   * Resolve-or-seed the active page:
   * 1. A live `activePage` wins — identity is durable.
   * 2. Side chat: the context's hosting tab is a real, non-chat page — bind it
   *    as `borrowed`.
   * 3. Full-screen chat (hosting tab is the chat surface) or no usable host:
   *    create a main-owned page.
   */
  async ensureActivePage(context: SolAgentHostBrowserHarnessContext | undefined): Promise<AgentPage> {
    const { page } = await this.ensureActivePageWithInfo(context)
    return page
  }

  async ensureActivePageWithInfo(
    context: SolAgentHostBrowserHarnessContext | undefined,
  ): Promise<{ page: AgentPage; created: boolean }> {
    this.touch()
    if (this.disposed) {
      throw new Error('Browser session has been disposed; start a new conversation turn to browse.')
    }
    if (this.activePage?.isLive()) {
      return { page: this.activePage, created: false }
    }
    this.activePage = null

    const seeded = this.seedFromContext(context)
    if (seeded) {
      return { page: seeded, created: false }
    }

    const created = await this.deps.createOwnedPage({}, context)
    this.adoptPage(created)
    this.bind(created)
    return { page: created, created: true }
  }

  /** Create an agent-owned page and make it the active target. */
  async createPage(
    options: CreateOwnedPageOptions = {},
    context?: SolAgentHostBrowserHarnessContext,
  ): Promise<AgentPage> {
    this.touch()
    const page = await this.deps.createOwnedPage(options, context)
    this.adoptPage(page)
    this.bind(page)
    return page
  }

  /** Wrap an existing user tab as a borrowed page and make it the active target. */
  bindWebContents(wc: WebContents, options: { rendererManaged?: boolean } = {}): AgentPage {
    this.touch()
    const existing = this.pages.get(wc.id)
    if (existing?.isLive()) {
      if (options.rendererManaged) existing.rendererManaged = true
      this.bind(existing)
      return existing
    }
    const page = this.deps.wrapBorrowedPage(wc)
    if (options.rendererManaged) page.rendererManaged = true
    this.adoptPage(page)
    this.bind(page)
    return page
  }

  bind(page: AgentPage): void {
    this.activePage = page
  }

  listPages(): AgentPage[] {
    return [...this.pages.values()].filter((page) => page.isLive())
  }

  findPageByWebContentsId(id: number): AgentPage | null {
    const page = this.pages.get(id)
    return page?.isLive() ? page : null
  }

  /**
   * Release one page from the session. Renderer-managed pages get their tab
   * UI released (membership restore / close-owned); the page is unbound either
   * way. A released active page leaves `activePage` null so the next tool call
   * re-seeds.
   */
  async releasePage(
    page: AgentPage,
    options: { closeOwned?: boolean } = {},
    context?: SolAgentHostBrowserHarnessContext,
  ): Promise<void> {
    this.pages.delete(page.wc.id)
    if (this.activePage === page) this.activePage = null
    if (page.rendererManaged) {
      await this.deps.releaseRendererPage(page, {
        closeOwned: options.closeOwned === true && page.kind === 'owned',
      }, context)
    }
  }

  /**
   * Dispose the whole session.
   * - `conversation-deleted`: owned pages close (their conversation is gone).
   * - `conversation-closed` / `idle`: owned projected tabs are HANDED TO THE
   *   USER (ownership released, tab survives) — a tab the user may be reading
   *   must not vanish because a conversation went quiet.
   * - `quit`: detach CDP only; Electron tears the rest down.
   */
  async dispose(reason: AgentBrowserSessionDisposeReason): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const pages = [...this.pages.values()]
    this.pages.clear()
    this.activePage = null

    for (const page of pages) {
      if (reason === 'quit') {
        await page.detachCdp()
        continue
      }
      if (page.rendererManaged) {
        await this.deps
          .releaseRendererPage(page, {
            closeOwned: reason === 'conversation-deleted' && page.kind === 'owned',
          })
          .catch(() => undefined)
      }
      await page.detachCdp()
    }
  }

  private adoptPage(page: AgentPage): void {
    this.pages.set(page.wc.id, page)
    page.onDestroyed(() => {
      this.pages.delete(page.wc.id)
      if (this.activePage === page) this.activePage = null
    })
  }

  private seedFromContext(context: SolAgentHostBrowserHarnessContext | undefined): AgentPage | null {
    const candidates = [
      parseWebContentsId(context?.currentBrowserTab?.tabId),
      parseWebContentsId(context?.identity?.browserTabId),
    ]
    for (const id of candidates) {
      if (id === null) continue
      const wc = this.deps.findWebContentsById(id)
      if (!wc) continue
      if (isChatSurfaceUrl(safeUrl(wc))) continue
      return this.bindWebContents(wc)
    }
    return null
  }
}

function safeUrl(wc: WebContents): string {
  try {
    return wc.getURL()
  } catch {
    return ''
  }
}
