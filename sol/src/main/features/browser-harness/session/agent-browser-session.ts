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
  groupTitle?: string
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
   * Fork-native lookup: browser tab id → live WebContents. Context tab ids
   * (`currentBrowserTab.tabId`, `identity.browserTabId`) are browser tab ids,
   * NOT WebContents ids — the chat host sends `String(identity.browserTabId)`
   * — so seeding must resolve through this before falling back to a raw
   * WebContents-id lookup.
   */
  findWebContentsByBrowserTabId(id: number): WebContents | null
  /**
   * Record the renderer shell behind the current leased call. Disposal runs
   * after the turn's lease is gone, so the wiring needs a shell noted on
   * EVERY session entry point (seed, bind, create) — not just owned-page
   * creation — or claim-only sessions can never release their tab UI.
   */
  noteShell(context: SolAgentHostBrowserHarnessContext | undefined): void
  /**
   * Best-effort: mark an auto-seeded borrowed page as agent-controlled in the
   * renderer so it shows the same claimed-tab chrome an explicit
   * `browser_claim_tab` would, and is released at turn end. Sets the page's
   * rendererTab/rendererManaged on success. Optional so tests and headless
   * contexts can omit it.
   */
  markSeededBorrowed?(
    page: AgentPage,
    context: SolAgentHostBrowserHarnessContext | undefined,
  ): Promise<void>
  /**
   * Release a renderer-managed page: clear borrowed claimed-tab chrome, or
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
 * renderer-managed pages are released at turn end so their claimed-tab chrome
 * cannot linger. Borrowed user tabs are unbound; owned agent-created tabs are
 * handed to the user without closing, while their live page stays selectable
 * for this session until identity changes or the page is destroyed.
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
  async ensureActivePage(
    context: SolAgentHostBrowserHarnessContext | undefined,
    options: CreateOwnedPageOptions = {},
  ): Promise<AgentPage> {
    const { page } = await this.ensureActivePageWithInfo(context, options)
    return page
  }

  async ensureActivePageWithInfo(
    context: SolAgentHostBrowserHarnessContext | undefined,
    options: CreateOwnedPageOptions = {},
  ): Promise<{ page: AgentPage; created: boolean }> {
    if (this.disposed) {
      throw new Error('Browser session has been disposed; start a new conversation turn to browse.')
    }
    this.touch()
    this.deps.noteShell(context)
    if (this.activePage?.isLive()) {
      return { page: this.activePage, created: false }
    }
    this.activePage = null

    const seeded = this.seedFromContext(context)
    if (seeded) {
      // An auto-seeded attached page is agent-controlled for this turn — give
      // it the same claimed-tab chrome an explicit claim would. Best-effort:
      // failures leave the page bound and drivable, just without the indicator.
      await this.deps.markSeededBorrowed?.(seeded, context)
      return { page: seeded, created: false }
    }

    const created = await this.deps.createOwnedPage(options, context)
    if (this.disposed) {
      await this.discardPageAfterDisposal(created, context)
      throw new Error('Browser session was disposed while creating its page; start a new conversation turn to browse.')
    }
    this.adoptPage(created)
    this.bind(created)
    return { page: created, created: true }
  }

  /** Create an agent-owned page and make it the active target. */
  async createPage(
    options: CreateOwnedPageOptions = {},
    context?: SolAgentHostBrowserHarnessContext,
  ): Promise<AgentPage> {
    if (this.disposed) {
      throw new Error('Browser session has been disposed; start a new conversation turn to browse.')
    }
    this.touch()
    this.deps.noteShell(context)
    const page = await this.deps.createOwnedPage(options, context)
    if (this.disposed) {
      await this.discardPageAfterDisposal(page, context)
      throw new Error('Browser session was disposed while creating its page; start a new conversation turn to browse.')
    }
    this.adoptPage(page)
    this.bind(page)
    return page
  }

  /** Wrap an existing user tab as a borrowed page and make it the active target. */
  bindWebContents(
    wc: WebContents,
    options: { rendererManaged?: boolean; context?: SolAgentHostBrowserHarnessContext } = {},
  ): AgentPage {
    this.touch()
    this.deps.noteShell(options.context)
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
   * UI released (claimed chrome clear / close-owned); the page is unbound
   * either way. A released active page leaves `activePage` null so the next
   * tool call re-seeds.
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

  async releaseAgentControlledTabsAtTurnEnd(context?: SolAgentHostBrowserHarnessContext): Promise<number> {
    const pages = this.listPages().filter((page) => (
      page.rendererManaged
    ))
    for (const page of pages) {
      if (page.kind === 'borrowed') {
        await this.releasePage(page, { closeOwned: false }, context)
        continue
      }
      await this.deps.releaseRendererPage(page, { closeOwned: false }, context)
      page.rendererManaged = false
    }
    return pages.length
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

  /**
   * A page that finished creating after dispose() already ran would leak: the
   * dispose pass cleared `pages` before this page existed. Close it instead
   * of adopting it into a dead session.
   */
  private async discardPageAfterDisposal(
    page: AgentPage,
    context: SolAgentHostBrowserHarnessContext | undefined,
  ): Promise<void> {
    if (page.rendererManaged) {
      await this.deps
        .releaseRendererPage(page, { closeOwned: true }, context)
        .catch(() => undefined)
    }
    await page.detachCdp()
  }

  private seedFromContext(context: SolAgentHostBrowserHarnessContext | undefined): AgentPage | null {
    for (const candidate of seedCandidates(context)) {
      const id = parseWebContentsId(candidate.rawTabId)
      if (id === null) continue
      // Context tab ids are fork-native browser tab ids, so that lookup is
      // authoritative; the WebContents-id lookup stays as a fallback for
      // harness-driven contexts that address WebContents directly.
      const resolved = [
        this.deps.findWebContentsByBrowserTabId(id),
        this.deps.findWebContentsById(id),
      ]
      for (const wc of resolved) {
        if (!wc) continue
        const liveUrl = safeUrl(wc)
        if (isChatSurfaceUrl(liveUrl)) continue
        // Either lookup can go stale and point at a different page than the
        // candidate describes. Seeding is the one place identity is inferred
        // from the context rather than bound by an explicit claim, so when
        // the candidate names a URL the live page must corroborate it; on
        // mismatch, fall through to the next candidate (and ultimately an
        // owned page) instead of durably binding the wrong tab.
        if (candidate.expectedUrl && !urlsMatch(liveUrl, candidate.expectedUrl)) continue
        return this.bindWebContents(wc, { context })
      }
    }
    return null
  }
}

type SeedCandidate = { rawTabId: unknown; expectedUrl: string }

/**
 * Ordered seed candidates for a browser turn. The chat-attached current tab
 * leads when it is actually one of the visible tabs; when it is stale (named
 * as current but no longer in the visible set) the eligible visible tabs lead
 * instead, so a side chat seeds the page the user is looking at rather than a
 * previously-current background tab. `identity.browserTabId` stays LAST and
 * uncorroborated because, for a side chat, it can resolve to the chat host's
 * own surface — seeding it ahead of the visible attached page made the first
 * browser action target the chat page and open a stray owned tab instead of
 * borrowing the attached page.
 */
function seedCandidates(
  context: SolAgentHostBrowserHarnessContext | undefined,
): SeedCandidate[] {
  const current = context?.currentBrowserTab
  const visible = context?.visibleBrowserTabs ?? []
  const currentTabId = current?.tabId !== undefined && current.tabId !== null
    ? String(current.tabId)
    : null
  const visibleTabIds = new Set(visible.map((tab) => String(tab.tabId)))
  const currentIsVisible = currentTabId !== null && visibleTabIds.has(currentTabId)

  const currentCandidate: SeedCandidate[] = current
    ? [{ rawTabId: current.tabId, expectedUrl: current.url?.trim() ?? '' }]
    : []
  // Chat surfaces never enter the renderer's visible set, but guard anyway so
  // a stale snapshot can't seed the agent's own UI.
  const visibleCandidates: SeedCandidate[] = visible
    .filter((tab) => currentTabId === null || String(tab.tabId) !== currentTabId)
    .filter((tab) => !isChatSurfaceUrl(tab.url))
    .map((tab) => ({ rawTabId: tab.tabId, expectedUrl: tab.url?.trim() ?? '' }))
  const identityCandidate: SeedCandidate[] = [
    { rawTabId: context?.identity?.browserTabId, expectedUrl: '' },
  ]

  return currentIsVisible
    ? [...currentCandidate, ...visibleCandidates, ...identityCandidate]
    : [...visibleCandidates, ...currentCandidate, ...identityCandidate]
}

function safeUrl(wc: WebContents): string {
  try {
    return wc.getURL()
  } catch {
    return ''
  }
}

function normalizeUrlForMatch(raw: string): string {
  try {
    const url = new URL(raw)
    url.hash = ''
    return `${url.origin}${url.pathname}${url.search}`
  } catch {
    return raw
  }
}

function urlsMatch(left: string, right: string): boolean {
  if (!left || !right) return false
  return left === right || normalizeUrlForMatch(left) === normalizeUrlForMatch(right)
}
