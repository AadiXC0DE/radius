import { describe, expect, it } from 'vitest'
import { Globe, Layers, LayoutGrid, Pencil, Search, SquareTerminal } from 'lucide-react'
import type { ToolItem } from '@inspector/chat-core'

import {
  generateExploreSummary,
  getCompactNestedToolLabel,
  getExploreToolCategory,
  getLastExploreToolIcon,
  getMcpSummary,
  getSearchDetailLabel,
  isMcpToolItem,
} from '../exploreEventModel'
import { __sharedInterleavedExploreViewTest } from '../SharedInterleavedExploreView'

function tool(overrides: Partial<ToolItem>): ToolItem {
  return {
    kind: 'tool',
    key: overrides.callId ?? 'tool-1',
    runId: 'run-1',
    callId: overrides.callId ?? 'call-1',
    label: '',
    status: 'completed',
    ...overrides,
  }
}

describe('explore event model', () => {
  it('generates stable summary grammar for all compact categories', () => {
    const items = [
      tool({ callId: 'read', label: 'Read package.json', tool: { kind: 'read', protocol: 'native', isExploreLike: true } }),
      tool({ callId: 'edit', label: 'Edited src/app.tsx', tool: { kind: 'edit', protocol: 'native', isExploreLike: true } }),
      tool({ callId: 'skill', toolName: 'skill', label: 'Ran skill' }),
      tool({ callId: 'ls', label: 'Listed files', tool: { kind: 'ls', protocol: 'native', isExploreLike: true } }),
      tool({ callId: 'search', label: 'Searched for "mcp"', tool: { kind: 'grep', protocol: 'native', isExploreLike: true } }),
      tool({ callId: 'command', label: 'Ran node -v', tool: { kind: 'terminal', protocol: 'bash', isExploreLike: true } }),
      tool({ callId: 'fetch', label: 'Fetched docs', toolName: 'WebFetch' }),
      tool({ callId: 'mcp', toolName: 'CodexMcpTool', label: 'search:openaiDeveloperDocs', tool: { kind: 'unknown', protocol: 'mcp', isExploreLike: true, mcp: { serverId: 'openaiDeveloperDocs', toolName: 'search' } } }),
      tool({ callId: 'generic', label: 'Checked status' }),
    ]

    expect(generateExploreSummary(items)).toBe(
      '1 file, 1 file edit, 1 skill, 1 directory, 1 search, 1 command, 1 fetch, 1 MCP tool, and 1 action',
    )
  })

  it('normalizes compact subevent labels to completed grammar', () => {
    expect(getCompactNestedToolLabel(tool({
      label: 'Search for "scrollbarGutter"',
      toolName: 'CodexWebSearch',
      tool: { kind: 'search', protocol: 'web', isExploreLike: true },
    }))).toBe('Searched for "scrollbarGutter"')

    expect(getCompactNestedToolLabel(tool({
      label: 'Run: node -v',
      tool: { kind: 'terminal', protocol: 'bash', isExploreLike: true },
    }))).toBe('Ran node -v')

    expect(getCompactNestedToolLabel(tool({
      label: 'Searching',
      toolName: 'CodexWebSearch',
      payload: { args: { query: 'MCP docs' } },
      tool: { kind: 'search', protocol: 'web', isExploreLike: true },
    }))).toBe('Searched web for "MCP docs"')
  })

  it('normalizes generic search labels before they are combined with active verbs', () => {
    expect(getSearchDetailLabel(tool({
      label: 'Searching',
      tool: { kind: 'search', protocol: 'web', isExploreLike: true },
    }), 'Searching', 'web')).toBe('web')

    expect(getSearchDetailLabel(tool({
      label: 'Searching',
      payload: { args: { query: 'chat event labels' } },
      tool: { kind: 'search', protocol: 'web', isExploreLike: true },
    }), 'Searching', 'web')).toBe('web for chat event labels')

    expect(getSearchDetailLabel(tool({
      label: 'Searching',
      tool: { kind: 'grep', protocol: 'native', isExploreLike: true },
    }), 'Searching', 'workspace')).toBe('workspace')

    expect(getSearchDetailLabel(tool({
      label: 'Searching for plan mode',
      tool: { kind: 'grep', protocol: 'native', isExploreLike: true },
    }), 'Searching for plan mode', 'workspace')).toBe('for plan mode')
  })

  it('selects the last subevent icon from the current category', () => {
    expect(getLastExploreToolIcon([tool({ label: 'Searched for "x"', tool: { kind: 'grep', protocol: 'native', isExploreLike: true } })])).toBe(Search)
    expect(getLastExploreToolIcon([tool({ label: 'Searched web for "x"', tool: { kind: 'search', protocol: 'web', isExploreLike: true } })])).toBe(Globe)
    expect(getLastExploreToolIcon([tool({ label: 'Ran node -v', tool: { kind: 'terminal', protocol: 'bash', isExploreLike: true } })])).toBe(SquareTerminal)
    expect(getLastExploreToolIcon([tool({ label: 'Edited file', tool: { kind: 'edit', protocol: 'native', isExploreLike: true } })])).toBe(Pencil)
    expect(getLastExploreToolIcon([tool({ label: 'Fetched docs', toolName: 'WebFetch' })])).toBe(Globe)
    expect(getLastExploreToolIcon([tool({ toolName: 'skill', label: 'Ran skill' })])).toBe(Layers)
    expect(getLastExploreToolIcon([tool({ label: 'Checked status' })])).toBe(LayoutGrid)
  })

  it('detects MCP-only headings without needing repeated subevent icons', () => {
    const mcpTool = tool({
      toolName: 'CodexMcpTool',
      label: 'search:openaiDeveloperDocs',
      tool: {
        kind: 'unknown',
        protocol: 'mcp',
        isExploreLike: true,
        mcp: { serverId: 'openaiDeveloperDocs', toolName: 'search' },
      },
    })

    expect(isMcpToolItem(mcpTool)).toBe(true)
    expect(getExploreToolCategory(mcpTool)).toBe('mcp')
    expect(getMcpSummary([mcpTool])).toBe('Openai Developer Docs')
  })

  it('summarizes browser harness failures as harness actions instead of fetched pages or commands', () => {
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'browser-observe',
        toolName: 'browser_observe',
        label: 'Observing browser',
        status: 'cancelled',
        tool: { kind: 'unknown', protocol: 'native', isExploreLike: false },
        payload: { result: { error: 'Cannot use tool' } },
      }),
      tool({
        callId: 'browser-run',
        toolName: 'browser_run',
        label: 'Using the browser',
        status: 'cancelled',
        tool: { kind: 'unknown', protocol: 'native', isExploreLike: false },
        payload: { result: { error: 'Cannot use tool' } },
      }),
    ])

    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Used the browser')
  })

  it('shows started browser harness calls before args or output arrive', () => {
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'browser-observe',
        toolName: 'browser_observe',
        label: 'Observing browser',
        status: 'started',
        tool: { kind: 'unknown', protocol: 'native', isExploreLike: false },
      }),
      tool({
        callId: 'browser-run',
        toolName: 'browser_run',
        label: 'Using the browser',
        status: 'started',
        tool: { kind: 'unknown', protocol: 'native', isExploreLike: false },
      }),
    ])

    expect(model.details).toMatchObject([
      {
        verb: 'called',
        label: 'browser observation',
        isRunning: true,
      },
      {
        verb: 'called',
        label: 'browser',
        isRunning: true,
      },
    ])
    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Using the browser')
  })

  it('keeps browser harness code and payload inspectable for expanded rows', () => {
    const item = tool({
      callId: 'browser-run',
      toolName: 'browser_run',
      label: 'Using the browser',
      status: 'completed',
      payload: {
        args: {
          code: 'return fetch("https://rdap.org/domain/solbrowser.com").then((r) => r.status)',
        },
        result: {
          success: {
            content: [{ type: 'text', text: '404' }],
            details: { status: 404 },
          },
        },
      },
    })

    const payload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(item)

    expect(payload.code).toContain('rdap.org/domain/solbrowser.com')
    expect(payload.visibleJson).toContain('"toolName": "browser_run"')
    expect(payload.visibleJson).toContain('[shown in JavaScript block')
    expect(payload.copyText).toContain('rdap.org/domain/solbrowser.com')
    expect(payload.copyText).toContain('"status": 404')
  })

  it('keeps a single completed browser harness row expandable even when its label matches the summary', () => {
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'browser-run',
        toolName: 'browser_run',
        label: 'Using the browser',
        status: 'completed',
        payload: {
          args: {
            code: "return document.body?.innerText || ''",
          },
          result: {
            success: {
              content: [{ type: 'text', text: 'visible text' }],
              details: { ok: true },
            },
          },
        },
      }),
    ])

    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Used the browser')
    expect(__sharedInterleavedExploreViewTest.hasOnlyRedundantSingleDetail(
      model,
      'Used the browser',
      false,
    )).toBe(false)
  })

  it('keeps sed reads in the command detail lane', () => {
    const command = "sed -n '1,120p' sol/src/renderer/features/tabs/components/tabs-bar.tsx"
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'sed-read',
        toolName: 'Read',
        label: 'Reading tabs-bar.tsx:1-120',
        payload: {
          args: { command },
          result: {
            success: {
              command,
              stdout: 'file contents',
              stderr: '',
              exitCode: 0,
            },
          },
        },
        tool: { kind: 'read', protocol: 'bash', isExploreLike: true, command },
      }),
    ])

    expect(model.details).toMatchObject([
      {
        verb: 'ran',
        label: command,
      },
    ])
    expect(__sharedInterleavedExploreViewTest.shouldRenderCommandShellDisclosure(model.details[0])).toBe(true)
    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Ran 1 command')
  })

  it('keeps list-only shell exploration expandable with command metadata', () => {
    const command = 'ls -la packages/chat-ui/src'
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'list-files',
        toolName: 'CodexCommandExec',
        label: 'Listed files',
        payload: {
          args: { command },
          result: {
            success: {
              command,
              stdout: 'agent-items\nhelpers\ntools\n',
              stderr: '',
              exitCode: 0,
            },
          },
        },
        tool: { kind: 'terminal', protocol: 'bash', isExploreLike: true, command },
      }),
    ])

    expect(model.details).toMatchObject([
      {
        verb: 'listed',
        label: 'files',
      },
    ])
    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Listed files')
    expect(__sharedInterleavedExploreViewTest.hasOnlyRedundantSingleDetail(
      model,
      'Listed files',
      false,
    )).toBe(false)
    expect(__sharedInterleavedExploreViewTest.getDirectCommandShellDetail(model)).toMatchObject({
      verb: 'listed',
      label: 'files',
    })
    expect(__sharedInterleavedExploreViewTest.shouldRenderCommandShellDisclosure(model.details[0])).toBe(true)
    expect(__sharedInterleavedExploreViewTest.commandOutputFromTool(model.details[0].tool!)).toMatchObject({
      command,
      output: 'agent-items\nhelpers\ntools\n',
      exitCode: 0,
      hasError: false,
    })
  })

  it('summarizes memory file reads without exposing implementation filenames', () => {
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'memory-read',
        toolName: 'Read',
        label: 'Read 2026-06-04T06-30-41-000Z-chat-ui-edit-rows.md',
        payload: {
          args: {
            path: '/Users/test/.codex/memories/rollout_summaries/2026-06-04T06-30-41-000Z-chat-ui-edit-rows.md',
          },
        },
        tool: { kind: 'read', protocol: 'native', isExploreLike: true },
      }),
    ])

    expect(model.details).toMatchObject([
      {
        verb: 'explored',
        label: 'memory',
        isMemoryRead: true,
      },
    ])
    expect(__sharedInterleavedExploreViewTest.shouldRenderCommandShellDisclosure(model.details[0])).toBe(false)
    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Read memory')
  })

  it('keeps memory sed reads in the memory detail lane', () => {
    const command = "sed -n '1,120p' /Users/test/.codex/memories/MEMORY.md"
    const model = __sharedInterleavedExploreViewTest.buildWorkModel([
      tool({
        callId: 'memory-sed-read',
        toolName: 'Bash',
        label: 'Reading MEMORY.md:1-120',
        payload: {
          args: { command },
          result: {
            success: {
              command,
              stdout: 'memory contents',
              stderr: '',
              exitCode: 0,
            },
          },
        },
        tool: { kind: 'terminal', protocol: 'bash', isExploreLike: true, command },
      }),
    ])

    expect(model.details).toMatchObject([
      {
        verb: 'explored',
        label: 'memory',
        isMemoryRead: true,
      },
    ])
    expect(__sharedInterleavedExploreViewTest.shouldRenderCommandShellDisclosure(model.details[0])).toBe(false)
    expect(__sharedInterleavedExploreViewTest.generateWorkSummary(model)).toBe('Read memory')
  })

  it('redacts browser screenshot image data, typed text, and clipboard text in expanded rows', () => {
    const screenshot = tool({
      callId: 'browser-screenshot',
      toolName: 'browser_screenshot',
      label: 'Taking browser screenshot',
      status: 'completed',
      payload: {
        args: {},
        result: {
          success: {
            content: [
              { type: 'text', text: '{ "ok": true, "image": { "data": "[image data omitted]" } }' },
              { type: 'image', mimeType: 'image/png', data: 'YWJjZGVm' },
            ],
            details: {
              ok: true,
              width: 10,
              height: 10,
              image: { mimeType: 'image/png', data: 'YWJjZGVm' },
            },
          },
        },
      },
    })
    const typeItem = tool({
      callId: 'browser-type',
      toolName: 'browser_type',
      label: 'Typing in browser',
      status: 'completed',
      payload: {
        args: { text: 'sensitive text' },
        result: { success: { ok: true, charCount: 14 } },
      },
    })
    const clipboardWrite = tool({
      callId: 'browser-clipboard-write',
      toolName: 'browser_clipboard_write_text',
      label: 'Writing browser clipboard',
      status: 'completed',
      payload: {
        args: { text: 'clipboard secret' },
        result: { success: { ok: true, charCount: 16 } },
      },
    })
    const clipboardRead = tool({
      callId: 'browser-clipboard-read',
      toolName: 'browser_clipboard_read_text',
      label: 'Reading browser clipboard',
      status: 'completed',
      payload: {
        args: {},
        result: { success: { ok: true, text: 'clipboard secret', charCount: 16 } },
      },
    })
    const richClipboard = tool({
      callId: 'browser-clipboard-rich',
      toolName: 'browser_clipboard_read',
      label: 'Reading browser clipboard',
      status: 'completed',
      payload: {
        args: {},
        result: {
          success: {
            ok: true,
            itemCount: 1,
            items: [{ entries: [{ mime_type: 'text/plain', text: 'clipboard secret' }, { mimeType: 'image/png', base64: 'YWJjZGVm' }] }],
          },
        },
      },
    })

    const screenshotPayload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(screenshot)
    const typePayload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(typeItem)
    const clipboardWritePayload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(clipboardWrite)
    const clipboardReadPayload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(clipboardRead)
    const richClipboardPayload = __sharedInterleavedExploreViewTest.browserHarnessPayloadView(richClipboard)

    expect(screenshotPayload.visibleJson).toContain('[image data omitted]')
    expect(screenshotPayload.copyText).toContain('[image data omitted]')
    expect(screenshotPayload.visibleJson).not.toContain('YWJjZGVm')
    expect(screenshotPayload.copyText).not.toContain('YWJjZGVm')
    expect(typePayload.visibleJson).toContain('[redacted 14 chars]')
    expect(typePayload.copyText).toContain('[redacted 14 chars]')
    expect(typePayload.visibleJson).not.toContain('sensitive text')
    expect(typePayload.copyText).not.toContain('sensitive text')
    expect(clipboardWritePayload.visibleJson).toContain('[redacted 16 chars]')
    expect(clipboardWritePayload.copyText).not.toContain('clipboard secret')
    expect(clipboardReadPayload.visibleJson).toContain('[clipboard text omitted 16 chars]')
    expect(clipboardReadPayload.copyText).toContain('[clipboard text omitted 16 chars]')
    expect(clipboardReadPayload.visibleJson).not.toContain('clipboard secret')
    expect(clipboardReadPayload.copyText).not.toContain('clipboard secret')
    expect(richClipboardPayload.visibleJson).toContain('[clipboard text omitted 16 chars]')
    expect(richClipboardPayload.visibleJson).toContain('[base64 data omitted]')
    expect(richClipboardPayload.visibleJson).not.toContain('clipboard secret')
    expect(richClipboardPayload.visibleJson).not.toContain('YWJjZGVm')
  })
})
