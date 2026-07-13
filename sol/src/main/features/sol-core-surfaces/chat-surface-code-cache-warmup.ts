import { WebContentsView } from 'electron'

import { buildSolCoreExtensionSurfaceUrl } from '@shared/sol-core-surfaces'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

import { loadSolCoreExtensionForProfile } from './loader'

/**
 * One-shot hidden warm-up load of the sol-core chat surface (the newtab).
 *
 * chrome-extension:// scripts participate in Chromium's on-disk V8 code cache
 * (GeneratedCodeCache, `<partition>/Code Cache/js`) via the local Electron
 * fork's extension code-cache scheme registration. Even with that in place,
 * Chromium's default heuristic only PRODUCES a script's code cache on its
 * second load within 72h (the first load just records a timestamp), so a
 * fresh profile - or any Electron upgrade, which invalidates the cache via
 * V8's version/flag hash - pays full parse+compile for the ~3.6MB chat bundle
 * on the first two Cmd+T loads.
 *
 * This module loads the chat page once per profile partition per app run in a
 * hidden, detached WebContentsView whose webPreferences force
 * `v8CacheOptions: 'bypassHeatCheck'`: the full code cache is produced on this
 * single hidden load, off the interaction path. The user's first Cmd+T then
 * deserializes bytecode from disk instead of re-parsing/re-compiling. While
 * the warm view is alive it also keeps the extension renderer process (and
 * its in-memory script/compilation caches) warm for any chat load that lands
 * in the same process.
 *
 * Deliberately NOT a BrowserWindow: sol quits on `window-all-closed` and
 * recreates windows from the `activate` handler based on
 * `BrowserWindow.getAllWindows()`, so a hidden window would corrupt both. A
 * detached WebContentsView is invisible to window accounting, is never shown
 * or focused, writes no history (it is not a shell tab), and is torn down
 * after a settle window or a hard deadline.
 *
 * Relationship to the warm newtab surface (Cmd+T primary path, see
 * @shared/tabs/warm-newtab-surface and the renderer's
 * warm-newtab-surface keeper): this module stays a one-shot THROWAWAY load
 * on purpose. It cannot be the adoption source — promote-into-window is a
 * renderer-scoped fork API and this view is main-process — and its
 * `bypassHeatCheck` load is exactly what makes the keeper's own hidden boot
 * (which uses real-tab webPreferences, i.e. the code-cache CONSUMER flags)
 * fast on fresh profiles. The two are complementary: this produces the code
 * cache once per partition; the keeper keeps one adoptable surface warm per
 * window.
 */

const WARMUP_START_DELAY_MS = 3_000
/**
 * The chat boot entry dynamically imports the main app chunk after
 * first paint; code cache production happens after each module executes.
 * Keep the hidden view alive long enough for that chain to finish.
 */
const WARMUP_SETTLE_AFTER_LOAD_MS = 10_000
const WARMUP_MAX_LIFETIME_MS = 45_000

const CHAT_SURFACE_WARMUP_DISABLE_ENV = 'SOL_DISABLE_CHAT_SURFACE_WARMUP'

const warmedPartitions = new Set<string>()

export interface ChatSurfaceCodeCacheWarmupOptions {
  startDelayMs?: number
  settleMs?: number
  maxLifetimeMs?: number
  env?: NodeJS.ProcessEnv
  log?: Pick<Console, 'info' | 'warn'>
  /** Test seams. */
  loadExtension?: typeof loadSolCoreExtensionForProfile
  buildChatUrl?: () => string | null
  createView?: (partition: string) => ChatSurfaceWarmupView
  scheduleTimeout?: (callback: () => void, delayMs: number) => void
}

export interface ChatSurfaceWarmupView {
  webContents: {
    loadURL: (url: string) => Promise<unknown>
    close: () => void
    isDestroyed: () => boolean
    setAudioMuted: (muted: boolean) => void
    once: (event: 'render-process-gone', listener: () => void) => unknown
  }
}

export function isChatSurfaceWarmupDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[CHAT_SURFACE_WARMUP_DISABLE_ENV] === '1'
}

export function resetChatSurfaceCodeCacheWarmupForTests(): void {
  warmedPartitions.clear()
}

function defaultScheduleTimeout(callback: () => void, delayMs: number): void {
  // unref: a pending warm-up must never keep a quitting app alive.
  setTimeout(callback, delayMs).unref()
}

function createDetachedWarmupView(partition: string): ChatSurfaceWarmupView {
  return new WebContentsView({
    webPreferences: {
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Parity with tab contentviews (SOL_CONTENT_WEB_PREFERENCES in
      // tab-manager: 'enableBlinkFeatures=WebBluetooth,AIPromptAPI,plugins=yes').
      // Sandbox parity matters most: V8 validates code-cache blobs against the
      // producing process's flag hash, and sandboxed vs node-enabled renderers
      // run with different V8 flags.
      enableBlinkFeatures: 'WebBluetooth,AIPromptAPI',
      plugins: true,
      // Produce the full code cache on this single load instead of Chromium's
      // default two-load heuristic. Consumption on real tabs needs no opt-in.
      v8CacheOptions: 'bypassHeatCheck',
    },
  })
}

async function runChatSurfaceWarmup(
  profile: BrowserShellProfileRecord,
  options: ChatSurfaceCodeCacheWarmupOptions,
): Promise<void> {
  const log = options.log ?? console
  const loadExtension = options.loadExtension ?? loadSolCoreExtensionForProfile
  const buildChatUrl = options.buildChatUrl ?? (() => buildSolCoreExtensionSurfaceUrl('chat'))
  const createView = options.createView ?? createDetachedWarmupView
  const scheduleTimeout = options.scheduleTimeout ?? defaultScheduleTimeout
  const settleMs = options.settleMs ?? WARMUP_SETTLE_AFTER_LOAD_MS
  const maxLifetimeMs = options.maxLifetimeMs ?? WARMUP_MAX_LIFETIME_MS

  // Memoized per session in the loader; usually resolves as 'already-loaded'.
  const extensionResult = await loadExtension(profile)
  if (extensionResult.status !== 'loaded' && extensionResult.status !== 'already-loaded') {
    return
  }

  const chatUrl = buildChatUrl()
  if (!chatUrl) {
    log.warn('[browser-shell:sol-core-extension] chat surface warm-up skipped: no chat surface url')
    return
  }

  const startedAtMs = Date.now()
  let view: ChatSurfaceWarmupView | null = createView(profile.partition)
  const teardown = (): void => {
    const contents = view?.webContents
    view = null
    if (!contents || contents.isDestroyed()) return
    try {
      contents.close()
    } catch {
      // Already gone (e.g. app teardown raced the timer).
    }
  }

  scheduleTimeout(teardown, maxLifetimeMs)
  try {
    view.webContents.setAudioMuted(true)
    view.webContents.once('render-process-gone', teardown)
    await view.webContents.loadURL(chatUrl)
  } catch (error) {
    log.warn('[browser-shell:sol-core-extension] chat surface warm-up load failed', {
      profileId: profile.id,
      error: error instanceof Error ? error.message : String(error),
    })
    teardown()
    return
  }
  log.info('[browser-shell:sol-core-extension] chat surface warm-up loaded', {
    profileId: profile.id,
    partition: profile.partition,
    loadMs: Date.now() - startedAtMs,
  })
  scheduleTimeout(teardown, settleMs)
}

/**
 * Schedules the one-shot warm-up for a profile's partition. Safe to call for
 * every managed-window registration: only the first call per persistent
 * partition per app run does anything, and the actual load starts after a
 * delay so it never competes with window startup or session restore.
 *
 * Returns true when a warm-up was scheduled.
 */
export function scheduleChatSurfaceCodeCacheWarmup(
  profile: BrowserShellProfileRecord | null | undefined,
  options: ChatSurfaceCodeCacheWarmupOptions = {},
): boolean {
  if (!profile) return false
  if (isChatSurfaceWarmupDisabled(options.env ?? process.env)) return false
  // Non-persistent partitions keep their code cache in memory only; a hidden
  // warm load would be pure overhead there.
  if (!profile.partition.startsWith('persist:')) return false
  if (warmedPartitions.has(profile.partition)) return false
  warmedPartitions.add(profile.partition)

  const scheduleTimeout = options.scheduleTimeout ?? defaultScheduleTimeout
  const log = options.log ?? console
  scheduleTimeout(() => {
    runChatSurfaceWarmup(profile, options).catch((error) => {
      log.warn('[browser-shell:sol-core-extension] chat surface warm-up failed', {
        profileId: profile.id,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }, options.startDelayMs ?? WARMUP_START_DELAY_MS)
  return true
}
