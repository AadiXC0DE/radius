import { app, session, type Privileges, type Session } from 'electron'
import { join } from 'node:path'

import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import {
  BROWSER_SHELL_SCHEME,
  BROWSER_SHELL_SCHEME_PRIVILEGES,
  registerBrowserShellSchemeAsPrivileged,
} from '@main/lib/internal-pages/register-browser-shell-scheme'
import {
  hostChannelsOf,
  pageChannelsOf,
  type InternalPage,
} from '@shared/internal-pages/define'
import { CHAT_PAGE } from '@shared/internal-pages/contracts/chat'
import { DOWNLOADS_PAGE } from '@shared/internal-pages/contracts/downloads'
import { EDITING_EVENTS_PAGE } from '@shared/internal-pages/contracts/editing-events'
import { TAB_TEAROUT_DEBUG_PAGE } from '@shared/internal-pages/contracts/tab-tearout-debug'

// Catalogue of every internal page the browser-shell ships. Each entry is a
// contract from `@shared/internal-pages/contracts/<name>.ts` — the contract
// owns the scheme, route pattern, output directory, and the message channel
// declarations. Adding a page is one line here plus the matching React
// source under `src/renderer/internal-pages/<name>/`.
export const INTERNAL_PAGES: readonly InternalPage[] = [
  TAB_TEAROUT_DEBUG_PAGE,
  EDITING_EVENTS_PAGE,
  DOWNLOADS_PAGE,
  CHAT_PAGE,
]

// Resolve `out/internal-pages/<name>/` whether the app is running from a
// dev launch (`out/main/main.js`) or a packaged bundle (`<asar>/out/main/`).
// Both layouts keep the renderer/internal-pages outputs siblings of `main/`,
// so going up one level from `__dirname` (= `out/main/`) lands in `out/`,
// where `internal-pages/<outputDir>/` lives.
function resolveInternalPageDir(outputDir: string): string {
  return join(__dirname, '..', 'internal-pages', outputDir)
}

// Sessions that have already had the scheme handler installed for them.
// Idempotency guard so repeat profile bootstraps do not double-register.
const handledSessions = new WeakSet<Session>()

type ContentViewPagesApi = {
  registerScheme: (config: {
    scheme: string
    privileges?: Privileges
  }) => Promise<void>
  registerPage: (registration: {
    scheme: string
    pattern: string
    file?: string
    directory?: string
    html?: string
    bridge?: {
      allowedEmbedderChannels?: string[]
      allowedPageChannels?: string[]
    }
  }) => Promise<void>
}

function getContentViewPagesApi(ses: Session): ContentViewPagesApi | null {
  const profileSession: Session & { contentViewPages?: ContentViewPagesApi } = ses
  const api = profileSession.contentViewPages
  return api ?? null
}

// Wire `browser-shell://` plus every page in `INTERNAL_PAGES` into the given
// session. Safe to call multiple times for the same session.
export async function registerInternalPagesForSession(
  ses: Session,
): Promise<void> {
  const api = getContentViewPagesApi(ses)
  if (!api) {
    console.warn(
      '[internal-pages] session.contentViewPages is unavailable; internal pages will not load',
    )
    return
  }

  if (handledSessions.has(ses)) return
  handledSessions.add(ses)

  try {
    registerBrowserShellSchemeAsPrivileged()
    await api.registerScheme({
      scheme: BROWSER_SHELL_SCHEME,
      privileges: BROWSER_SHELL_SCHEME_PRIVILEGES,
    })

    for (const page of INTERNAL_PAGES) {
      const directory = resolveInternalPageDir(page.outputDir)
      // Surface missing builds early — without the on-disk bundle the route
      // is registered but every navigation falls through to `Response.error()`
      // and the user sees Chromium's "site can't be reached" page even
      // though they typed the right URL.
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { existsSync } = require('node:fs') as typeof import('node:fs')
        if (!existsSync(directory)) {
          console.warn(
            `[internal-pages] page bundle missing for ${page.scheme}://${page.pattern.replace(/^\//, '')} — expected "${directory}". Run \`pnpm build:internal-pages\`.`,
          )
        }
      } catch {
        // best-effort warning only
      }

      await api.registerPage({
        scheme: page.scheme,
        pattern: page.pattern,
        directory,
        // Allowlists derive directly from the contract, so the bridge can
        // never accept a channel the page or host hasn't declared, and the
        // host/page never sees a channel the bridge silently drops.
        bridge: {
          allowedPageChannels: [...pageChannelsOf(page)],
          allowedEmbedderChannels: [...hostChannelsOf(page)],
        },
      })
      console.log(
        `[internal-pages] registered ${page.scheme}://${page.pattern.replace(/^\//, '')} -> ${directory}`,
      )
    }
  } catch (error) {
    // Reset the guard so a subsequent retry can re-attempt registration.
    handledSessions.delete(ses)
    console.error('[internal-pages] failed to register browser-shell pages', error)
  }
}

// Register internal pages for every existing profile. Mirrors
// `enableChromeInternalPagesForAllProfiles` so that the call sites stay
// symmetric.
export async function registerInternalPagesForAllProfiles(
  registry: ProfileRegistry = getProfileRegistry(),
): Promise<void> {
  if (!app.isReady()) {
    await app.whenReady()
  }
  for (const profile of registry.listProfiles()) {
    const browserSession = session.fromPartition(profile.partition)
    await registerInternalPagesForSession(browserSession)
  }
}
