import { describe, expect, it } from 'vitest'

import {
  getBrowserHarnessPresentationToolName,
  getBrowserHarnessTarget,
  getBrowserHarnessTargetFromPayload,
  getBrowserHarnessToolInfo,
} from '../agent/browser-harness'

describe('browser harness tool metadata', () => {
  it('omits absent browser tab ids while preserving explicit nulls', () => {
    const info = getBrowserHarnessToolInfo('browser_run', undefined, {
      success: {
        details: {
          tab: {
            url: 'https://example.com/path',
            browserTabId: undefined,
          },
        },
      },
    })

    expect(info).toEqual({
      action: 'interact',
      target: {
        url: 'https://example.com/path',
        host: 'example.com',
        label: 'example.com',
      },
    })
    expect(info?.target).not.toHaveProperty('browserTabId')

    const detachedInfo = getBrowserHarnessToolInfo('browser_run', undefined, {
      success: {
        details: {
          tab: {
            url: 'https://example.com/path',
            browserTabId: null,
          },
        },
      },
    })

    expect(detachedInfo?.target).toMatchObject({
      browserTabId: null,
    })
  })

  it('merges restored claim metadata so favicon and live target identity both survive', () => {
    const info = getBrowserHarnessToolInfo('browser_claim_tab', undefined, {
      success: {
        details: {
          claimed: {
            tabId: '25',
            browserTabId: '81',
            webContentsId: 125,
            url: 'https://x.com/home',
            title: 'Home / X',
            favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
          },
          target: {
            id: 410,
            webContentsId: 410,
            targetId: 'wc:410',
            browserTabId: '81',
            url: 'https://x.com/i/lists',
            title: 'Lists / X',
          },
          observation: {
            tab: {
              id: 410,
              webContentsId: 410,
              targetId: 'wc:410',
              browserTabId: '81',
              url: 'https://x.com/i/lists',
              title: 'Lists / X',
            },
          },
        },
      },
    })

    expect(info?.target).toEqual({
      tabId: '25',
      id: 410,
      webContentsId: 410,
      targetId: 'wc:410',
      browserTabId: '81',
      url: 'https://x.com/i/lists',
      title: 'Lists / X',
      favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
      host: 'x.com',
      label: 'x.com',
    })
  })

  it('retains the stable renderer tab id when browser_run completion details omit it', () => {
    const target = getBrowserHarnessTarget('browser_run', {
      browserTarget: {
        tabId: '4',
        browserTabId: '6',
        webContentsId: 6,
        url: 'https://x.com/',
        favicon: 'data:image/png;base64,x-event',
      },
    }, {
      success: {
        details: {
          tab: {
            id: 6,
            browserTabId: '6',
            webContentsId: 6,
            url: 'https://x.com/',
            title: 'X. It’s what’s happening / X',
            favicon: 'data:image/png;base64,x-event',
          },
        },
      },
    })

    expect(target).toMatchObject({
      tabId: '4',
      id: 6,
      browserTabId: '6',
      webContentsId: 6,
      favicon: 'data:image/png;base64,x-event',
    })
  })

  it('uses the current browser tab favicon for browser_tabs results', () => {
    const info = getBrowserHarnessToolInfo('browser_tabs', undefined, {
      success: {
        details: {
          currentBrowserTab: {
            tabId: '32',
            browserTabId: '96',
            rendererWebContentsId: 132,
            url: 'https://www.reddit.com/r/programming/',
            title: 'programming - Reddit',
            favicon: 'https://www.redditstatic.com/shreddit/assets/favicon/64x64.png',
          },
        },
      },
    })

    expect(info?.target).toMatchObject({
      tabId: '32',
      browserTabId: '96',
      url: 'https://www.reddit.com/r/programming/',
      favicon: 'https://www.redditstatic.com/shreddit/assets/favicon/64x64.png',
    })
  })

  it('treats computer use as interactive activity and preserves its application target', () => {
    const info = getBrowserHarnessToolInfo('computer_use', {
      title: 'Inspect the open PDF',
      browserTarget: {
        applicationId: 'com.apple.Preview',
        applicationName: 'Preview',
        label: 'Preview',
      },
    })

    expect(info).toEqual({
      action: 'interact',
      target: {
        applicationId: 'com.apple.Preview',
        applicationName: 'Preview',
        label: 'Preview',
      },
    })
  })

  it('recognizes persisted cua_repl MCP events and recovers their application target', () => {
    const legacyTool = {
      toolName: 'CodexMcpTool',
      tool: {
        kind: 'unknown' as const,
        protocol: 'mcp' as const,
        isExploreLike: true,
        mcp: { serverId: 'cua_repl', toolName: 'js' },
      },
    }

    expect(getBrowserHarnessPresentationToolName(legacyTool)).toBe('computer_use')
    expect(getBrowserHarnessTargetFromPayload('computer_use', {
      args: {
        title: 'Inspect the open PDF',
        code: 'let app = await cua.getApp("Preview");',
      },
    })).toEqual({
      applicationName: 'Preview',
      label: 'Preview',
    })
  })

  it('prefers structured Codex computer-use metadata over source-code inspection', () => {
    expect(getBrowserHarnessTarget('computer_use', {
      code: `await cua.getApp("${'\\'.repeat(64)}`,
    }, {
      _meta: {
        'codex/toolSurface': {
          kind: 'computerUse',
          app: { appId: 'com.apple.Preview', displayName: 'Preview' },
        },
      },
    })).toEqual({
      applicationId: 'com.apple.Preview',
      applicationName: 'Preview',
      label: 'Preview',
    })
  })

  it('fails closed on malformed legacy computer-use source', () => {
    const startedAt = performance.now()
    expect(getBrowserHarnessTargetFromPayload('computer_use', {
      args: { code: `await cua.getApp("${'\\'.repeat(128)}` },
    })).toBeUndefined()
    expect(performance.now() - startedAt).toBeLessThan(100)
  })

  it('bounds oversized legacy computer-use source', () => {
    expect(getBrowserHarnessTargetFromPayload('computer_use', {
      args: { code: `await cua.getApp("Preview");${' '.repeat(65 * 1024)}` },
    })).toBeUndefined()
  })
})
