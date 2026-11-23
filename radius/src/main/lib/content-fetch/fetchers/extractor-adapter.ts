// Bridges the ported `ContentFetcher` API (electron-dev shape) into
// radius's `Extractor` API used by `pickExtractor` / `fetchTabAttachment`.
//
// Why this exists:
//   - Radius's @-mention pipeline routes through `pickExtractor(url)` and
//     calls `Extractor.run(ctx)` to get `{ markdown, methods, title }`.
//   - The ported electron-dev fetchers have a richer `ContentFetcher`
//     contract returning `{ ok, content: { markdown, raw, mediaType }, method }`
//     and require an Electron `Session` for cookie-aware fetches.
//   - This adapter wraps each fetcher as an `Extractor` so they slot
//     into the existing routing without changing the controller, the
//     prompt builder, or any downstream consumer.
//
// Resolution rules baked in:
//   - Priority 200 (above radius's selector extractors at 100 and the
//     generic at 0) — when both a fetcher and a selector exist for a
//     URL (github / reddit / linkedin / notion / google-serp), the
//     fetcher wins.
//   - Radius's user-facing `tab-context-{site}` flag gates the adapter's
//     `match()`. Flag off → match returns undefined → pickExtractor
//     falls through to the selector (if any) or generic.
//   - Session is resolved at call time from the descriptor's tabId
//     (`webContents.fromId(...)` → `.session`). No changes to radius's
//     `ExtractorContext`. A missing tab surfaces as `tabClosedDuringFetch`.
//
// What gets dropped (deliberate, documented):
//   - `ContentFetchResult.content.raw` and `.mediaType` are not
//     returned to radius. Downstream (`ResolvedAttachmentContent`) doesn't
//     surface them today; widening that contract is a separate PR.
//   - Canvas's PDF body fetch — fetcher returns the signed URL inside
//     `content.markdown`. Future PR can route mediaType:'application/pdf'
//     through radius's existing PDF pipeline.

import { createRequire } from 'node:module'
import type { Session, WebContents } from 'electron'

import {
  ContentFetchError as RadiusContentFetchError,
  type ContentFetchErrorCode,
} from '../../../../shared/content-fetch/content-fetch-models.ts'
import {
  runGenericExtractor,
  type Extractor,
  type ExtractorContext,
  type ExtractorName,
} from '../content-fetch-controller.ts'
import { tabContextDebugLog } from '../debug-log.ts'
import {
  getTabContextFlag,
  type TabContextFeatureFlags,
} from '../feature-flags.ts'
import type { ContentFetchError as FetcherError } from './errors.ts'
import type {
  ContentFetchContext as FetcherContext,
  ContentFetcher,
} from './types.ts'

const DEFAULT_TIMEOUT_MS = 15_000
const FETCHER_PRIORITY = 200

// Lazy electron loader. Calling `import { webContents } from 'electron'`
// at module load breaks bare Node test runners (no Electron host); the
// adapter is imported by tests for the typed API but only needs the
// real `webContents` when run() is invoked.
const lazyRequire = createRequire(import.meta.url)
type WebContentsModule = {
  fromId(id: number): WebContents | null
  getAllWebContents(): WebContents[]
}
function lazyWebContents(): WebContentsModule {
  const electron = lazyRequire('electron') as {
    webContents?: WebContentsModule
  }
  if (!electron.webContents) {
    throw new RadiusContentFetchError(
      'invalidState',
      'Electron webContents API is unavailable (adapter run() called outside an Electron host)',
    )
  }
  return electron.webContents
}

/**
 * Radius's renderer-side `tab.tabId` is NOT the same number space as the
 * main-process `webContents.id`. The renderer assigns its own
 * sequential token (e.g. "tab:1") that's only meaningful to radius's tab
 * manager; passing that integer to `webContents.fromId()` typically
 * resolves to the BrowserWindow shell instead of the user's actual tab.
 *
 * Existing radius extractors avoid this by routing through an IPC bridge
 * that the renderer interprets. The ported fetchers don't have that
 * bridge, so we resolve here in main by URL-matching against all live
 * webContents — the descriptor always carries `descriptor.url`, and
 * each tab has exactly one webContents with that URL (modulo
 * trailing-slash / query-param wobble we normalize for).
 */
function normalizeUrlForMatch(raw: string | undefined): string {
  return parseUrlForMatch(raw).normalized
}

/**
 * {@link normalizeUrlForMatch} plus the origin and pathname from the same
 * parse (null when `raw` does not parse).
 */
function parseUrlForMatch(raw: string | undefined): {
  normalized: string
  origin: string | null
  pathname: string | null
} {
  if (!raw) return { normalized: '', origin: null, pathname: null }
  try {
    const u = new URL(raw)
    u.hash = ''
    return { normalized: `${u.origin}${u.pathname}${u.search}`, origin: u.origin, pathname: u.pathname }
  } catch {
    return { normalized: raw, origin: null, pathname: null }
  }
}

function findWebContentsByDescriptorUrl(
  descriptorUrl: string | undefined,
): WebContents | null {
  if (!descriptorUrl) return null
  // Prefer same-origin same-pathname matches over bare-origin
  // matches: a chip for /r/wholesome/ should pick a wholesome tab
  // over an arbitrary reddit.com tab, even if both have the same
  // origin.
  const {
    normalized: target,
    origin: targetOrigin,
    pathname: targetPathPrefix,
  } = parseUrlForMatch(descriptorUrl)
  if (!target) return null
  let urlMatch: WebContents | null = null
  let pathPrefixMatch: WebContents | null = null
  let prefixMatch: WebContents | null = null
  // Radius's `<contentview>` element unbinds a tab's webContents when the
  // chat panel takes focus (or the tab isn't currently in a visible
  // contentview). The wc stays ALIVE — radius re-binds it on tab-switch
  // — but it disappears from `webContents.getAllWebContents()` while
  // detached. We MUST therefore enumerate via our own lifecycle
  // tracker (subscribed to `app.on('web-contents-created')`) which
  // sees every wc whether or not it is currently bound to a view.
  // `getAllWebContents()` is queried first as a fast path and to
  // catch any wcs created before the tracker installed.
  const lifecycleTracker = getWebContentsLifecycleTracker()
  const seenIds = new Set<number>()
  const candidates: WebContents[] = []
  for (const wc of lazyWebContents().getAllWebContents()) {
    seenIds.add(wc.id)
    candidates.push(wc)
  }
  for (const entry of lifecycleTracker.liveAlive()) {
    if (seenIds.has(entry.wcId)) continue
    seenIds.add(entry.wcId)
    candidates.push(entry.wc)
  }
  for (const wc of candidates) {
    if (wc.isDestroyed()) continue
    const wcUrl = wc.getURL()
    const { normalized, origin: wcOrigin, pathname: wcPathname } = parseUrlForMatch(wcUrl)
    if (!normalized) continue
    if (normalized === target) return wc
    if (!urlMatch && wcUrl === descriptorUrl) urlMatch = wc
    if (targetOrigin && wcOrigin === targetOrigin && wcPathname !== null) {
      if (
        targetPathPrefix &&
        (wcPathname === targetPathPrefix ||
          wcPathname.startsWith(targetPathPrefix))
      ) {
        if (!pathPrefixMatch) pathPrefixMatch = wc
      }
      if (!prefixMatch) prefixMatch = wc
    }
  }
  return urlMatch ?? pathPrefixMatch ?? prefixMatch
}

/**
 * Main-process lifecycle tracker for tab webContents.
 *
 * Radius's `<contentview>` element unbinds a tab's webContents when the
 * chat panel takes focus (or the tab isn't currently in a visible
 * contentview). The wc stays alive — radius re-binds it on tab switch —
 * but it disappears from `electron.webContents.getAllWebContents()`
 * while detached. The matcher used to rely solely on
 * `getAllWebContents()` and would fail to find unbound-but-alive tabs,
 * surfacing as `tabClosedDuringFetch` in the chat prompt.
 *
 * The tracker subscribes to `app.on('web-contents-created')` once at
 * module load so it sees every wc the moment it spawns, holds a
 * reference, and only drops on the wc's `destroyed` event. The matcher
 * then unions `getAllWebContents()` (fast path) with the tracker's
 * `liveAlive()` snapshot to find tabs regardless of bind state.
 */
interface TrackedWebContents {
  wc: WebContents
  wcId: number
  destroyed: boolean
}
let lifecycleTrackerSingleton: ReturnType<typeof installWebContentsLifecycleTracker> | null = null
function getWebContentsLifecycleTracker() {
  if (!lifecycleTrackerSingleton) {
    lifecycleTrackerSingleton = installWebContentsLifecycleTracker()
  }
  return lifecycleTrackerSingleton
}
// Install the tracker eagerly so we catch every wc creation, including
// tabs opened before the user attempts the first chat extraction.
try {
  getWebContentsLifecycleTracker()
} catch {
  /* ignore — install will retry on first matcher use */
}
function installWebContentsLifecycleTracker() {
  const tracked = new Map<number, TrackedWebContents>()
  try {
    const electron = lazyRequire('electron') as {
      app?: { on(event: string, cb: (event: unknown, wc: WebContents) => void): unknown }
    }
    if (!electron.app?.on) {
      return {
        liveAlive: () => [] as TrackedWebContents[],
      }
    }
    electron.app.on('web-contents-created', (_evt, wc: WebContents) => {
      const entry: TrackedWebContents = { wc, wcId: wc.id, destroyed: false }
      tracked.set(wc.id, entry)
      try {
        wc.on('destroyed', () => {
          entry.destroyed = true
          tracked.delete(wc.id)
        })
      } catch {
        // ignore — some wcs reject listener attach during teardown
      }
    })
  } catch {
    // ignore — module load order edge case
  }
  return {
    liveAlive: () =>
      Array.from(tracked.values()).filter((entry) => {
        if (entry.destroyed) return false
        try { return !entry.wc.isDestroyed() } catch { return false }
      }),
  }
}

/**
 * Test hook: lets unit tests inject a stub session resolver so they
 * don't need a live Electron WebContents to exercise `run()`. Mirrors
 * the `setExecInTabForTesting` pattern from `webcontents-exec.ts`.
 *
 * Production passes `null` (the default) and the adapter uses
 * `webContents.fromId(...)` directly.
 */
export type SessionResolver = (tabIdRaw: string | undefined, fetcherName: string) => Session
let sessionResolverOverride: SessionResolver | null = null
export function setSessionResolverForTesting(override: SessionResolver | null): void {
  sessionResolverOverride = override
}

export interface FetcherAsExtractorOptions {
  /**
   * Radius-side feature flag that gates this fetcher. When false, the
   * adapter's `match()` returns undefined so `pickExtractor` falls
   * through. When the flag does not exist for this fetcher (e.g. a
   * future fetcher with no radius-side flag), pass `null` to opt out of
   * gating.
   */
  featureFlagKey: keyof TabContextFeatureFlags | null
}

/**
 * Wrap a ported `ContentFetcher` so it can be registered with radius's
 * `registerExtractor`. The returned `Extractor` slots transparently
 * into the existing @-mention pipeline.
 */
export function fetcherAsExtractor(
  fetcher: ContentFetcher,
  opts: FetcherAsExtractorOptions,
): Extractor {
  return {
    // Cast: fetcher names happen to overlap with the ExtractorName
    // union (github, reddit, ...). New fetcher names that aren't in
    // the union will compile-error here — desired, surfaces the need
    // to update the union.
    name: fetcher.name as ExtractorName,

    match(url: string): number | undefined {
      if (opts.featureFlagKey) {
        const flagValue = getTabContextFlag(opts.featureFlagKey)
        if (flagValue !== true) return undefined
      }

      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        return undefined
      }

      // The fetcher's match() takes a descriptor too, but most
      // fetchers only check `Boolean(descriptor.tabId)` and the URL.
      // We don't have the real descriptor at match-time, so pass a
      // minimal stub with a non-empty tabId placeholder. The real
      // descriptor (with the actual tabId) is used at run() time.
      const stubDescriptor = {
        kind: 'browser-tab' as const,
        tabId: 'match-time-stub',
        tabIds: ['match-time-stub'],
        url,
      }

      return fetcher.match(parsed, stubDescriptor) ? FETCHER_PRIORITY : undefined
    },

    async run(ctx: ExtractorContext) {
      const { descriptor, options } = ctx
      const url = descriptor.url ?? ''
      if (!url) {
        throw new RadiusContentFetchError(
          'invalidState',
          `[${fetcher.name}] descriptor.url is required`,
        )
      }

      let parsedUrl: URL
      try {
        parsedUrl = new URL(url)
      } catch (err) {
        throw new RadiusContentFetchError(
          'unsupportedURL',
          `[${fetcher.name}] invalid url: ${url}`,
          { cause: String(err) },
        )
      }

      const tabIdRaw = descriptor.tabId ?? descriptor.tabIds[0]
      let resolvedWc: WebContents | null = null
      let session: Session
      if (sessionResolverOverride) {
        // Test path — the override is responsible for whatever it
        // returns. We don't try to resolve a real webContents here.
        session = sessionResolverOverride(tabIdRaw, fetcher.name)
      } else {
        resolvedWc = resolveWebContentsForTab({
          tabIdRaw,
          descriptorUrl: url,
          fetcherName: fetcher.name,
        })
        session = resolvedWc.session
      }

      // Override descriptor.tabId so the fetcher's
      // `parseTabWebContentsId` produces the *real* main-process
      // webContents.id rather than radius's renderer-side tab token.
      const fetchDescriptor = resolvedWc
        ? { ...descriptor, tabId: String(resolvedWc.id) }
        : descriptor

      const signal = options.timeoutMs
        ? AbortSignal.timeout(options.timeoutMs)
        : new AbortController().signal

      const fetchCtx: FetcherContext = {
        descriptor: fetchDescriptor,
        url: parsedUrl,
        signal,
        session,
        log: {
          debug: (...args) => tabContextDebugLog(`[fetcher:${fetcher.name}]`, ...args),
          warn: (...args) => tabContextDebugLog(`[fetcher:${fetcher.name}:warn]`, ...args),
          error: (...args) => tabContextDebugLog(`[fetcher:${fetcher.name}:error]`, ...args),
        },
        // Radius has its own telemetry pipeline; the fetcher's per-event
        // hook is not wired through (parallel system). Treat as no-op
        // for now — radius's `emitFetch` in content-fetch-controller still
        // runs at the outer level.
        telemetry: () => {},
        options: { timeoutMs: options.timeoutMs },
      }

      tabContextDebugLog(`[fetcher:${fetcher.name}] run url=${url}`)
      let result
      try {
        result = await fetcher.fetch(fetchCtx)
      } catch (err) {
        // Treat a thrown ContentFetchError-with-isBenign:true the same
        // as a returned `{ ok:false, error:{ isBenign:true } }` — fall
        // through to the generic extractor so the agent gets *some*
        // page content even when the specialized fetcher's
        // executeJavaScript hung and was internally aborted.
        if (
          err &&
          typeof err === 'object' &&
          'isBenign' in err &&
          (err as { isBenign?: boolean }).isBenign === true
        ) {
          tabContextDebugLog(
            `[fetcher:${fetcher.name}] threw benign — falling back to generic`,
          )
          const generic = await runGenericExtractor(ctx)
          return {
            markdown: generic.markdown,
            methods: [
              fetcher.name,
              `fetcher:${fetcher.name}@v${fetcher.version}-threw-benign`,
              ...generic.methods,
            ],
            title: generic.title ?? descriptor.title ?? undefined,
            references: generic.references,
            page: generic.page,
          }
        }
        throw err
      }

      if (!result.ok) {
        // Benign failure (wrong page shape — e.g. reddit homepage when
        // the fetcher only handles thread pages, github repo home when
        // it only handles issue/PR pages) → fall back to radius's generic
        // extractor so the agent still gets html2markdown of the page
        // body. Hard errors (network, parsing, internal) still throw.
        if (result.error.isBenign) {
          tabContextDebugLog(
            `[fetcher:${fetcher.name}] benign ${result.error.category} → falling back to generic`,
          )
          const generic = await runGenericExtractor(ctx)
          return {
            markdown: generic.markdown,
            methods: [
              fetcher.name,
              `fetcher:${fetcher.name}@v${fetcher.version}-fellthrough-${result.error.category.toLowerCase()}`,
              ...generic.methods,
            ],
            title: generic.title ?? descriptor.title ?? undefined,
            references: generic.references,
            page: generic.page,
          }
        }
        throw translateFetcherError(result.error, fetcher.name)
      }

      return {
        markdown: result.content.markdown,
        methods: [fetcher.name, `fetcher:${fetcher.name}@v${fetcher.version}`],
        // ContentFetcher doesn't carry title separately; descriptor.title
        // is the best we have. Generic extractor returns title from the
        // renderer transport response, which we don't have here.
        title: descriptor.title ?? undefined,
      }
    },
  }
}

/**
 * Resolve the Electron `Session` for a tab. Radius's tabId is an opaque
 * renderer-assigned token like "tab:1" — NOT the main-process
 * `webContents.id` — so we cannot just `webContents.fromId(...)` on
 * it. Resolution falls back to URL-matching against all live
 * webContents (the chip carries `descriptor.url`).
 *
 * Throws radius's `tabClosedDuringFetch` if the tab is gone — radius's
 * existing extractors raise the same code, so downstream error
 * handling treats this case identically.
 */
function resolveSessionForTabId(tabIdRaw: string | undefined, fetcherName: string): Session {
  return resolveWebContentsForTab({ tabIdRaw, descriptorUrl: undefined, fetcherName }).session
}

interface ResolveOpts {
  tabIdRaw: string | undefined
  descriptorUrl: string | undefined
  fetcherName: string
}

function resolveWebContentsForTab(opts: ResolveOpts): WebContents {
  const { tabIdRaw, descriptorUrl, fetcherName } = opts
  if (!tabIdRaw && !descriptorUrl) {
    throw new RadiusContentFetchError(
      'tabClosedDuringFetch',
      `[${fetcherName}] descriptor has no tabId or url to resolve`,
    )
  }

  // First try URL-matching across live webContents — radius's renderer
  // tab tokens don't map to main-process webContents IDs, so this is
  // the path that actually finds the user's tab.
  const byUrl = findWebContentsByDescriptorUrl(descriptorUrl)
  if (byUrl) return byUrl

  // Fall back to numeric lookup for the case where the tabId DOES
  // happen to coincide with the webContents.id (tests, or explicit
  // main-side invocations). This is the legacy behavior.
  if (tabIdRaw) {
    const parsed = Number.parseInt(tabIdRaw.trim().replace(/^tab:/, ''), 10)
    if (Number.isFinite(parsed)) {
      const wc = lazyWebContents().fromId(parsed)
      if (wc && !wc.isDestroyed()) {
        // Only accept the fromId result if its URL matches the
        // descriptor — otherwise we'd be running the script against
        // an unrelated webContents (e.g. the Radius shell window).
        if (!descriptorUrl || normalizeUrlForMatch(wc.getURL()) === normalizeUrlForMatch(descriptorUrl)) {
          return wc
        }
      }
    }
  }

  throw new RadiusContentFetchError(
    'tabClosedDuringFetch',
    `[${fetcherName}] no live WebContents for tab ${tabIdRaw ?? '?'} (url=${descriptorUrl ?? '?'})`,
    { tabId: tabIdRaw ?? null, url: descriptorUrl ?? null },
  )
}

/**
 * Map fetcher-side `ContentFetchErrorCategory` → radius's broader
 * `ContentFetchErrorCode`. Best-effort; benign categories collapse
 * onto radius's `extractorThrew` so the controller logs and the
 * descriptor surfaces a clean failure to the user.
 */
function translateFetcherError(err: FetcherError, fetcherName: string): RadiusContentFetchError {
  const code: ContentFetchErrorCode = (() => {
    switch (err.category) {
      case 'NETWORK':
        return 'invalidResponseStatusCode'
      case 'NOT_FOUND':
        return 'unsupportedURL'
      case 'PARSING':
        return 'invalidResponseData'
      case 'TIMEOUT':
        return 'extractorTimeout'
      case 'VALIDATION':
        return 'unsupportedURL'
      case 'INTERNAL':
      default:
        return 'extractorThrew'
    }
  })()

  return new RadiusContentFetchError(code, `[${fetcherName}] ${err.message}`, {
    fetcherCategory: err.category,
    fetcherMethod: err.method,
    isBenign: err.isBenign,
  })
}

export const __test = {
  FETCHER_PRIORITY,
  resolveSessionForTabId,
  translateFetcherError,
  DEFAULT_TIMEOUT_MS,
}
