import type { WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { agentTabOwnerId } from '@shared/tabs/agent-tabs'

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
const SEED_RETRY_ATTEMPTS = 12
const SEED_RETRY_DELAY_MS = 150

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function contextNamesTab(context: RadiusAgentHostBrowserHarnessContext | undefined): boolean {
  const current = context?.currentBrowserTab
  return Boolean(
    (current && (current.browserTabId !== undefined || current.rendererWebContentsId !== undefined || current.tabId)) ||
    (context?.visibleBrowserTabs ?? []).length > 0,
  )
}

export const NO_TARGET_SELECTED_ERROR =
  'No browser target is selected. From a full-screen chat, open a background tab with the Radius CLI policy, then call browser_claim_tab with the returned tab_... id before using browser_navigate or browser_run.'

export type AgentBrowserSessionDeps = {
  /**
   * Main-owned page creation (page factory). Receives the triggering call's
   * context so the factory can use the live turn's renderer transport.
   */
  createOwnedPage(
    options: CreateOwnedPageOptions,
    context: RadiusAgentHostBrowserHarnessContext | undefined,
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
   * Optional: one-line description of the tabs the agent could claim right
   * now, appended to the no-target error so the agent can go straight to
   * `browser_claim_tab` instead of spending a `browser_tabs` round trip.
   */
  describeClaimableTabs?(context: RadiusAgentHostBrowserHarnessContext | undefined): Promise<string | null>
  /**
   * Record the renderer shell behind the current leased call. Disposal runs
   * after the turn's lease is gone, so the wiring needs a shell noted on
   * EVERY session entry point (seed, bind, create) — not just owned-page
   * creation — or claim-only sessions can never release their tab UI.
   */
  noteShell(context: RadiusAgentHostBrowserHarnessContext | undefined): void
  /**
   * Release a renderer-managed page: clear borrowed claimed-tab chrome, or
   * close/hand-over an owned tab. Must tolerate already-destroyed pages and a
   * missing context (session disposal runs after the turn's lease is gone).
   */
  releaseRendererPage(
    page: AgentPage,
    options: { closeOwned: boolean },
    context?: RadiusAgentHostBrowserHarnessContext,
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
  // Set when the active target dies underneath the session (tab closed,
  // renderer crashed) rather than being deliberately released. While set, a
  // bare ensure (browser_run with no navigation intent) refuses to invent a
  // replacement tab: the old fallback silently adopted the newtab page — a
  // chat-shaped surface that assertions then graded against. Cleared by any
  // explicit target acquisition (claim, open, navigate, create).
  lostActivePage: { targetId: string; url: string; title: string } | null = null
  readonly pages = new Map<number, AgentPage>()
  // Domains whose saved skill has already been surfaced to the agent in this
  // session, so mid-run navigation disclosures fire once per domain.
  readonly disclosedSkillDomains = new Set<string>()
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
   *    fail closed until the caller explicitly opens and claims a tab.
   */
  async ensureActivePage(
    context: RadiusAgentHostBrowserHarnessContext | undefined,
    options: CreateOwnedPageOptions = {},
  ): Promise<AgentPage> {
    const { page } = await this.ensureActivePageWithInfo(context, {
      ...options,
      allowCreate: false,
    })
    return page
  }

  async ensureActivePageWithInfo(
    context: RadiusAgentHostBrowserHarnessContext | undefined,
    options: CreateOwnedPageOptions & {
      allowCreate?: boolean
      allowCreateOnLostTarget?: boolean
    } = {},
  ): Promise<{ page: AgentPage; created: boolean }> {
    const { allowCreate = true, allowCreateOnLostTarget, ...createOptions } = options
    if (this.disposed) {
      throw new Error('Browser session has been disposed; start a new conversation turn to browse.')
    }
    this.touch()
    this.deps.noteShell(context)
    if (this.activePage?.isLive()) {
      return { page: this.activePage, created: false }
    }
    if (this.activePage) {
      // The target died underneath the session (closed tab / crashed renderer),
      // as opposed to a deliberate release which nulls activePage first.
      this.lostActivePage = {
        targetId: this.activePage.targetId,
        url: this.activePage.url,
        title: this.activePage.title,
      }
    }
    this.activePage = null

    let seeded = this.seedFromContext(context)
    if (!seeded && !allowCreate && contextNamesTab(context)) {
      // A tab the renderer already reports (fresh `radius tab open`, a tab
      // still attaching) can lag the fork/WebContents lookups by a few hundred
      // milliseconds. When we would otherwise refuse, give the lookup a short
      // window instead of failing the agent's first call.
      for (let attempt = 0; attempt < SEED_RETRY_ATTEMPTS && !seeded; attempt += 1) {
        await sleep(SEED_RETRY_DELAY_MS)
        if (this.disposed) break
        seeded = this.seedFromContext(context)
      }
    }
    if (seeded) {
      this.lostActivePage = null
      return { page: seeded, created: false }
    }

    if (this.lostActivePage && !allowCreateOnLostTarget) {
      const lost = this.lostActivePage
      throw new Error(
        `The browser target this session was driving (${lost.targetId}${lost.url ? `, ${lost.url}` : ''}) is gone — the tab was closed or its renderer crashed. No replacement tab was created. Re-acquire a target explicitly: use the Radius CLI tab-opening policy for a new tab, then browser_claim_tab, or claim an existing user tab.`,
      )
    }

    if (!allowCreate) {
      // Failure-path diagnostic: which tab ids (and namespaces) the context
      // offered, so a "no target" report can be traced to a missing or
      // mismatched id instead of guessed at from the transcript.
      const current = context?.currentBrowserTab
      console.info('[browser-harness:session] no target to seed', JSON.stringify({
        identityBrowserTabId: context?.identity?.browserTabId ?? null,
        currentTabId: current?.tabId ?? null,
        currentBrowserTabId: current?.browserTabId ?? null,
        currentRendererWebContentsId: current?.rendererWebContentsId ?? null,
        currentUrl: current?.url ?? null,
        visibleBrowserTabs: (context?.visibleBrowserTabs ?? []).map((tab) => `${tab.tabId}/${tab.browserTabId ?? '-'}`),
        surfaceMode: context?.surfaceMode ?? null,
      }))
      throw new Error(`${NO_TARGET_SELECTED_ERROR}${await this.claimableTabsHint(context)}`)
    }

    const created = await this.deps.createOwnedPage(createOptions, context)
    if (this.disposed) {
      await this.discardPageAfterDisposal(created, context)
      throw new Error('Browser session was disposed while creating its page; start a new conversation turn to browse.')
    }
    this.lostActivePage = null
    this.adoptPage(created)
    this.bind(created)
    return { page: created, created: true }
  }

  /** Create an agent-owned page and make it the active target. */
  async createPage(
    options: CreateOwnedPageOptions = {},
    context?: RadiusAgentHostBrowserHarnessContext,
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
    this.lostActivePage = null
    this.adoptPage(page)
    this.bind(page)
    return page
  }

  /** Wrap an existing user tab as a borrowed page and make it the active target. */
  bindWebContents(
    wc: WebContents,
    options: { rendererManaged?: boolean; context?: RadiusAgentHostBrowserHarnessContext } = {},
  ): AgentPage {
    this.touch()
    this.deps.noteShell(options.context)
    const existing = this.pages.get(wc.id)
    if (existing?.isLive()) {
      if (options.rendererManaged) {
        existing.rendererManaged = true
        existing.rendererOwnerId = agentTabOwnerId(options.context?.controlLease)
      }
      this.lostActivePage = null
      this.bind(existing)
      return existing
    }
    const page = this.deps.wrapBorrowedPage(wc)
    if (options.rendererManaged) page.rendererManaged = true
    if (options.rendererManaged) page.rendererOwnerId = agentTabOwnerId(options.context?.controlLease)
    this.lostActivePage = null
    this.adoptPage(page)
    this.bind(page)
    return page
  }

  /**
   * Claim-only binding for lazily restored tabs. Prepare the page before it is
   * adopted into the session so a failed/slow restore cannot leave a phantom
   * active target behind. The renderer claim is rolled back by the caller.
   */
  async bindWebContentsForControl(
    wc: WebContents,
    options: {
      rendererManaged?: boolean
      context?: RadiusAgentHostBrowserHarnessContext
      expectedUrl?: string
      emulateBackground?: boolean
    } = {},
  ): Promise<AgentPage> {
    if (this.disposed) {
      throw new Error('Browser session has been disposed; start a new conversation turn to browse.')
    }
    this.touch()
    this.deps.noteShell(options.context)
    const existing = this.pages.get(wc.id)
    if (existing?.isLive()) {
      await existing.prepareForControl({
        expectedUrl: options.expectedUrl,
        emulateBackground: options.emulateBackground,
      })
      if (this.disposed) {
        throw new Error('Browser session was disposed while preparing the claim target.')
      }
      if (options.rendererManaged) existing.rendererManaged = true
      this.lostActivePage = null
      this.bind(existing)
      return existing
    }

    const page = this.deps.wrapBorrowedPage(wc)
    if (options.rendererManaged) page.rendererManaged = true
    try {
      await page.prepareForControl({
        expectedUrl: options.expectedUrl,
        emulateBackground: options.emulateBackground,
      })
    } catch (error) {
      await page.detachCdp().catch(() => undefined)
      throw error
    }
    if (this.disposed) {
      await page.detachCdp().catch(() => undefined)
      throw new Error('Browser session was disposed while preparing the claim target.')
    }
    this.lostActivePage = null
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
    context?: RadiusAgentHostBrowserHarnessContext,
  ): Promise<void> {
    this.pages.delete(page.wc.id)
    if (this.activePage === page) this.activePage = null
    if (page.rendererManaged) {
      await this.deps.releaseRendererPage(page, {
        closeOwned: options.closeOwned === true && page.kind === 'owned',
      }, context)
    }
  }

  async releaseAgentControlledTabsAtTurnEnd(context?: RadiusAgentHostBrowserHarnessContext): Promise<number> {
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
      if (this.activePage === page) {
        // Destroyed while still the active target: the tab died underneath the
        // session (user closed it, renderer crashed). Deliberate releases unbind
        // before any destruction, so they never take this branch.
        this.lostActivePage = { targetId: page.targetId, url: page.url, title: page.title }
        this.activePage = null
      }
    })
  }

  /**
   * A page that finished creating after dispose() already ran would leak: the
   * dispose pass cleared `pages` before this page existed. Close it instead
   * of adopting it into a dead session.
   */
  private async discardPageAfterDisposal(
    page: AgentPage,
    context: RadiusAgentHostBrowserHarnessContext | undefined,
  ): Promise<void> {
    if (page.rendererManaged) {
      await this.deps
        .releaseRendererPage(page, { closeOwned: true }, context)
        .catch(() => undefined)
    }
    await page.detachCdp()
  }

  private async claimableTabsHint(context: RadiusAgentHostBrowserHarnessContext | undefined): Promise<string> {
    if (!this.deps.describeClaimableTabs) return ''
    try {
      const described = await this.deps.describeClaimableTabs(context)
      return described ? ` ${described}` : ''
    } catch {
      return ''
    }
  }

  private seedFromContext(context: RadiusAgentHostBrowserHarnessContext | undefined): AgentPage | null {
    const current = context?.currentBrowserTab
    const expectedUrl = current?.url?.trim() ?? ''
    // Some renderer paths (the displayed-card snapshot) rebuild the current
    // tab with only its renderer handle. The visible-tab list for the same
    // handle still carries the fork-native / WebContents ids, so borrow them.
    const visibleTwin = current && (current.browserTabId === undefined || current.rendererWebContentsId === undefined)
      ? (context?.visibleBrowserTabs ?? []).find((tab) => tab.tabId === current.tabId)
      : undefined
    const nativeBrowserTabId = current?.browserTabId ?? visibleTwin?.browserTabId
    const rendererWebContentsId = current?.rendererWebContentsId ?? visibleTwin?.rendererWebContentsId
    const byBrowserTab = (id: number) => this.deps.findWebContentsByBrowserTabId(id)
    const byWebContents = (id: number) => this.deps.findWebContentsById(id)
    // A context tab carries up to three ids in different namespaces:
    // `browserTabId` (fork-native), `rendererWebContentsId` (main-process
    // WebContents), and `tabId` (the renderer's tab handle, which the chat
    // host also copies into `identity.browserTabId`). The renderer handle is
    // NOT a fork-native id — in a real session renderer tab 2 was native tab 3
    // — so it must only be a last-resort guess. Resolving the explicit ids
    // first is what lets a docked side chat browse its own tab without a
    // `browser_tabs` + `browser_claim_tab` detour.
    const candidates: Array<{ id: number | null; lookups: Array<(id: number) => WebContents | null> }> = [
      { id: parseWebContentsId(nativeBrowserTabId), lookups: [byBrowserTab] },
      { id: parseWebContentsId(rendererWebContentsId), lookups: [byWebContents] },
      { id: parseWebContentsId(current?.tabId), lookups: [byBrowserTab, byWebContents] },
      { id: parseWebContentsId(context?.identity?.browserTabId), lookups: [byBrowserTab, byWebContents] },
    ]
    for (const { id, lookups } of candidates) {
      if (id === null) continue
      for (const lookup of lookups) {
        const wc = lookup(id)
        if (!wc) continue
        const liveUrl = safeUrl(wc)
        if (isChatSurfaceUrl(liveUrl)) continue
        // Either lookup can go stale and point at a different page than the
        // context describes. Seeding is the one place identity is inferred
        // from the context rather than bound by an explicit claim, so when
        // the context names a URL the live page must corroborate it; on
        // mismatch, fall through to an owned page instead of durably binding
        // the wrong tab.
        if (expectedUrl && !urlsMatch(liveUrl, expectedUrl)) continue
        return this.bindWebContents(wc, { context })
      }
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
