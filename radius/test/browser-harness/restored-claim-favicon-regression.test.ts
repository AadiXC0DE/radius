import assert from 'node:assert/strict'
import test from 'node:test'

import * as browserHarnessModule from '@inspector/chat-core/agent/browser-harness'

import type { RadiusAgentHostBrowserHarnessContext } from '../../src/shared/agent-runtime/agent-host-contracts.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/hooks/use-contentview-runtime.ts'
import { snapshotTab } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-snapshots.ts'
import { faviconSourceForBrowserActivityTarget } from '../../src/renderer/features/chat/components/browser-activity-favicon.ts'
import { normalizeBrowserHarnessTab } from '../../src/main/features/browser-harness/operations/browser-harness-observation.ts'
import {
  rendererTabIdentity,
  resolveOwnedPageWebContents,
} from '../../src/main/features/browser-harness/session/page-factory.ts'
import { setBrowserHarnessRendererTabIdentity } from '../../src/main/features/browser-harness/session/renderer-tab-identity.ts'
import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'
import { codexBrowserPresentationDetails } from '../../src/main/lib/codex/dynamic-tools.ts'
import { FakeWebContents } from './helpers/session-fakes.ts'

type BrowserHarnessModule = typeof import('@inspector/chat-core/agent/browser-harness')

const browserHarness = Reflect.get(browserHarnessModule, 'default') ?? browserHarnessModule
const { getBrowserHarnessTargetFromPayload } = browserHarness as BrowserHarnessModule

type RestoredSite = {
  rendererTabId: number
  rendererWebContentsId: number
  browserTabId: number
  url: string
  title: string
  favicon: string
}

const restoredSites: RestoredSite[] = [
  {
    rendererTabId: 25,
    rendererWebContentsId: 125,
    browserTabId: 81,
    url: 'https://x.com/home',
    title: 'Home / X',
    favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
  },
  {
    rendererTabId: 32,
    rendererWebContentsId: 132,
    browserTabId: 96,
    url: 'https://www.reddit.com/r/programming/',
    title: 'programming - Reddit',
    favicon: 'https://www.redditstatic.com/shreddit/assets/favicon/64x64.png',
  },
]

function restoredBrowserTab(site: RestoredSite): BrowserTab {
  return {
    tabId: site.rendererTabId,
    openerTabId: -1,
    webContentsId: site.rendererWebContentsId,
    rendererWebContentsId: site.rendererWebContentsId,
    browserTabId: site.browserTabId,
    browserOpenerTabId: -1,
    browserWindowId: 1,
    url: site.url,
    title: site.title,
    active: false,
    pinned: false,
    highlighted: false,
    groupId: -1,
    frozen: false,
    discarded: false,
    needsAttention: false,
    autoDiscardable: true,
    audible: false,
    muted: false,
    mediaCapture: {
      capturingAudio: false,
      capturingVideo: false,
      capturingTab: false,
      capturingWindow: false,
      capturingDisplay: false,
      beingMirrored: false,
      beingCaptured: false,
    },
    loading: false,
    loadProgress: 1,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    favicons: [site.favicon],
  }
}

test('restored X and Reddit claims retain their favicon through the complete transcript pipeline', async () => {
  const snapshots = restoredSites.map((site) => snapshotTab(restoredBrowserTab(site), null, null))
  const context = {
    identity: {
      browserTabId: 500,
      conversationId: 'restored-browser-favicon-regression',
      sessionId: 'session-1',
      scopeId: 'scope-1',
      profileId: null,
      persistenceRootPath: '/tmp/restored-browser-favicon-regression',
    },
    browserUrl: 'radius://chat/?id=restored-browser-favicon-regression',
    openBrowserTabs: snapshots.map((snapshot) => ({
      tabId: snapshot.tabId,
      // The chat request can retain the pre-restart browser identity while the
      // renderer claim snapshot has already reconciled to the new native id.
      browserTabId: String(Number(snapshot.browserTabId) - 1),
      rendererWebContentsId: snapshot.identity.rendererWebContentsId ?? undefined,
      title: snapshot.title,
      url: snapshot.url,
      favicon: snapshot.favicon,
    })),
  } as RadiusAgentHostBrowserHarnessContext

  for (const [index, site] of restoredSites.entries()) {
    const snapshot = snapshots[index]
    assert.ok(snapshot)

    const webContents = new FakeWebContents(
      site.rendererWebContentsId,
      site.url,
      site.title,
    ) as FakeWebContents & { browserTabId?: number }
    webContents.browserTabId = site.browserTabId

    const resolved = await resolveOwnedPageWebContents(snapshot, {
      browserTabTarget: (browserTabId) => (
        browserTabId === site.browserTabId ? webContents.asWebContents() : null
      ),
      rendererTarget: (rendererWebContentsId) => (
        rendererWebContentsId === site.rendererWebContentsId ? webContents.asWebContents() : null
      ),
      candidates: () => [webContents.asWebContents()],
      sleep: async () => undefined,
    }, { attempts: 1 })

    setBrowserHarnessRendererTabIdentity(resolved, rendererTabIdentity(snapshot))
    const target = normalizeBrowserHarnessTab(context, resolved)
    const claimed = {
      tabId: snapshot.identity.tabId,
      browserTabId: snapshot.identity.browserTabId,
      webContentsId: snapshot.identity.rendererWebContentsId,
      title: snapshot.title,
      url: snapshot.url,
      favicon: snapshot.favicon,
      current: snapshot.active,
      active: snapshot.active,
      ownership: snapshot.ownership,
      groupId: snapshot.groupId,
      targetId: target.targetId,
      targetWebContentsId: target.webContentsId,
      agentSelected: true,
    }

    assert.equal(target.browserTabId, String(site.browserTabId))
    assert.equal(target.webContentsId, site.rendererWebContentsId)
    assert.equal(target.favicon, site.favicon)
    assert.equal(claimed.favicon, site.favicon)

    const callId = `claim-${site.browserTabId}`
    const normalizer = new CodexCanonicalEventNormalizer(
      `run-${site.browserTabId}`,
      `request-${site.browserTabId}`,
    )
    normalizer.recordDynamicToolResult(callId, codexBrowserPresentationDetails({
      claimed,
      target,
    }))
    const [event] = normalizer.normalize({
      method: 'item/completed',
      params: {
        item: {
          id: callId,
          type: 'dynamicToolCall',
          tool: 'browser_claim_tab',
          status: 'completed',
          arguments: { tabId: snapshot.tabId },
          content_items: [{ type: 'inputText', text: '{"ok":true}' }],
        },
      },
    })
    const transcriptTarget = getBrowserHarnessTargetFromPayload(
      'browser_claim_tab',
      event?.payload,
    )

    assert.equal(transcriptTarget?.browserTabId, String(site.browserTabId))
    assert.equal(transcriptTarget?.webContentsId, site.rendererWebContentsId)
    assert.equal(transcriptTarget?.favicon, site.favicon)

    // A stale New Tab favicon on the event never wins over the live site
    // favicon for the same-origin tab the ids still resolve to.
    assert.equal(faviconSourceForBrowserActivityTarget({
      ...transcriptTarget,
      favicon: 'radius://newtab/assets/favicon.svg',
    }, context.openBrowserTabs ?? []), site.favicon)
  }
})
