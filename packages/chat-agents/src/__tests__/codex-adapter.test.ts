import { describe, it, expect } from 'vitest'
import { codexAdapter } from '../codex'

describe('CodexAgentAdapter', () => {
  it('normalizes agent message deltas', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/agentMessage/delta',
      params: { delta: 'Hello' },
      inspector_run_id: 'run-1',
    })

    expect(event).toMatchObject({
      type: 'assistant',
      text: 'Hello',
      isFinal: false,
      runId: 'run-1',
    })
  })

  it('normalizes file change items with diff metadata', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'file-1',
          type: 'fileChange',
          status: 'completed',
          changes: [
            {
              path: 'src/index.ts',
              kind: 'modify',
              diff: '@@ line\n- old\n+ new\n',
            },
          ],
        },
      },
      inspector_run_id: 'run-2',
    })

    expect(event?.type).toBe('tool_call')
    if (event?.type !== 'tool_call') return
    expect(event.result?.success).toMatchObject({
      path: 'src/index.ts',
      diffString: '@@ line\n- old\n+ new\n',
      linesAdded: 1,
      linesRemoved: 1,
      newFile: false,
    })
  })

  it('normalizes non-patch file change content as file contents', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'file-1',
          type: 'fileChange',
          status: 'completed',
          changes: [
            {
              path: 'README.md',
              kind: 'add',
              diff: '# Title\n\n- item\n',
            },
          ],
        },
      },
      inspector_run_id: 'run-2',
    })

    expect(event?.type).toBe('tool_call')
    if (event?.type !== 'tool_call') return
    expect(event.result?.success).toMatchObject({
      path: 'README.md',
      afterFullFileContent: '# Title\n\n- item\n',
      linesAdded: 3,
      linesRemoved: 0,
      newFile: true,
    })
    expect(event.result?.success).not.toHaveProperty('diffString')
  })

  it('normalizes multi-file content changes as displayable file entries', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'file-1',
          type: 'fileChange',
          status: 'completed',
          changes: [
            {
              path: 'index.html',
              kind: 'add',
              diff: '<main>Todo</main>\n',
            },
            {
              path: 'styles.css',
              kind: 'add',
              diff: 'body { color: black; }\n',
            },
            {
              path: 'app.js',
              kind: 'add',
              diff: 'console.log(\"ready\")\n',
            },
          ],
        },
      },
      inspector_run_id: 'run-2',
    })

    expect(event?.type).toBe('tool_call')
    if (event?.type !== 'tool_call') return
    expect(event.args).toMatchObject({ path: '3 files' })
    expect(event.result?.success).toMatchObject({
      path: '3 files',
      linesAdded: 3,
      linesRemoved: 0,
      newFile: true,
      files: [
        {
          path: 'index.html',
          afterFullFileContent: '<main>Todo</main>\n',
          linesAdded: 1,
          newFile: true,
        },
        {
          path: 'styles.css',
          afterFullFileContent: 'body { color: black; }\n',
          linesAdded: 1,
          newFile: true,
        },
        {
          path: 'app.js',
          afterFullFileContent: 'console.log("ready")\n',
          linesAdded: 1,
          newFile: true,
        },
      ],
    })
    expect(event.result?.success).not.toHaveProperty('diffString')
    expect(event.result?.success).not.toHaveProperty('afterFullFileContent')
  })

  it('normalizes thread token usage into a context event', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 't1',
        tokenUsage: {
          modelContextWindow: 272000,
          last: { inputTokens: 1200, cachedInputTokens: 1000, cacheWriteInputTokens: 100, outputTokens: 80, reasoningOutputTokens: 30, totalTokens: 1280 },
          total: { inputTokens: 9000, cachedInputTokens: 7000, outputTokens: 400, reasoningOutputTokens: 200, totalTokens: 9400 },
        },
      },
      inspector_run_id: 'run-1',
    })
    expect(event).toMatchObject({
      type: 'context',
      subtype: 'updated',
      runId: 'run-1',
      usedTokens: 1280,
      maxTokens: 272000,
      inputTokens: 1200,
      outputTokens: 80,
      cachedTokens: 1100,
    })
    expect(codexAdapter.normalizeEvent({ __adapter: 'codex', method: 'thread/tokenUsage/updated', params: { threadId: 't1' }, inspector_run_id: 'run-1' })).toBeNull()
  })

  it('normalizes reasoning item/started to thinking started event', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/started',
      params: {
        itemId: 'rs_abc123',
        item: {
          type: 'reasoning',
          id: 'rs_abc123',
          summary: [],
          content: [],
        },
      },
      inspector_run_id: 'run-3',
    })

    expect(event).toMatchObject({
      type: 'thinking',
      subtype: 'started',
      runId: 'run-3',
      text: '',
    })
  })

  it('returns null for reasoning item/completed with text (already streamed via deltas)', () => {
    // Reasoning item/completed should return null even with text
    // The text was already streamed via summaryTextDelta events, so emitting it again
    // would cause duplicate thinking text in the UI
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        itemId: 'rs_abc123',
        item: {
          type: 'reasoning',
          id: 'rs_abc123',
          summary: ['First thought', 'Second thought'],
        },
      },
      inspector_run_id: 'run-4',
    })

    expect(event).toBeNull()
  })

  it('returns null for reasoning item/completed with no text', () => {
    // Reasoning item/completed with no text should return null
    // The processor handles thinking completion implicitly
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        itemId: 'rs_abc123',
        item: {
          type: 'reasoning',
          id: 'rs_abc123',
          summary: [],
        },
      },
      inspector_run_id: 'run-4',
    })

    expect(event).toBeNull()
  })

  it('normalizes reasoning summaryTextDelta to thinking delta event', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/reasoning/summaryTextDelta',
      params: {
        itemId: 'rs_abc123',
        delta: 'Processing...',
      },
      inspector_run_id: 'run-5',
    })

    expect(event).toMatchObject({
      type: 'thinking',
      subtype: 'delta',
      runId: 'run-5',
      text: 'Processing...',
    })
  })

  it('normalizes MCP tool call items with structured metadata and result shape', () => {
    const started = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/started',
      params: {
        item: {
          id: 'mcp-1',
          type: 'mcpToolCall',
          status: 'in_progress',
          server: 'inspector-gateway',
          tool: 'github__list_issues',
          arguments: { owner: 'inspector' },
        },
      },
      inspector_run_id: 'run-mcp',
    })
    const completed = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'mcp-1',
          type: 'mcpToolCall',
          status: 'completed',
          server: 'inspector-gateway',
          tool: 'github__list_issues',
          arguments: { owner: 'inspector' },
          result: { content: [{ type: 'text', text: 'ok' }] },
        },
      },
      inspector_run_id: 'run-mcp',
    })

    expect(started).toMatchObject({
      type: 'tool_call',
      subtype: 'started',
      callId: 'mcp-1',
      toolName: 'CodexMcpTool',
      toolLabel: 'list_issues:github',
      args: { server: 'github', name: 'list_issues', owner: 'inspector' },
      tool: {
        protocol: 'mcp',
        isExploreLike: true,
        mcp: { serverId: 'github', toolName: 'list_issues' },
      },
    })
    expect(completed).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      result: { success: { content: [{ type: 'text', text: 'ok' }] } },
      tool: {
        protocol: 'mcp',
        mcp: { serverId: 'github', toolName: 'list_issues' },
      },
    })
  })

  it('normalizes MCP progress with cached structured metadata', () => {
    codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/started',
      params: {
        item: {
          id: 'mcp-progress',
          type: 'mcpToolCall',
          status: 'in_progress',
          tool: 'linear__create_issue',
        },
      },
      inspector_run_id: 'run-mcp-progress',
    })

    const progress = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/mcpToolCall/progress',
      params: { itemId: 'mcp-progress', message: 'calling tool' },
      inspector_run_id: 'run-mcp-progress',
    })

    expect(progress).toMatchObject({
      type: 'tool_call',
      subtype: 'streaming',
      callId: 'mcp-progress',
      toolLabel: 'create_issue:linear',
      args: { server: 'linear', name: 'create_issue' },
      tool: {
        protocol: 'mcp',
        mcp: { serverId: 'linear', toolName: 'create_issue' },
      },
    })
  })

  it('normalizes completed web search labels with searched grammar', () => {
    const withQuery = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'search-1',
          type: 'webSearch',
          status: 'completed',
          query: 'scrollbarGutter',
        },
      },
      inspector_run_id: 'run-search',
    })
    const withoutQuery = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'search-2',
          type: 'webSearch',
          status: 'completed',
        },
      },
      inspector_run_id: 'run-search',
    })

    expect(withQuery).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      toolName: 'CodexWebSearch',
      toolLabel: 'Searched web for "scrollbarGutter"',
      args: { query: 'scrollbarGutter' },
    })
    expect(withoutQuery).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      toolName: 'CodexWebSearch',
      toolLabel: 'Searched web',
      args: {},
    })
  })

  it('normalizes completed command labels with ran grammar', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'cmd-1',
          type: 'commandExecution',
          status: 'completed',
          command: '/bin/zsh -lc "cd /tmp && node -v"',
          result: { stdout: 'v22.0.0\n', stderr: '', exitCode: 0 },
        },
      },
      inspector_run_id: 'run-command',
    })

    expect(event).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      toolName: 'CodexCommandExec',
      toolLabel: 'Ran node -v',
      args: { command: '/bin/zsh -lc "cd /tmp && node -v"' },
    })
  })

  it('ignores non-string command stdout wrappers', () => {
    const event = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'cmd-empty-content',
          type: 'commandExecution',
          status: 'completed',
          command: 'pnpm dlx postcss-cli input.css -o output.css',
          result: {
            stdout: { content: [] },
            stderr: { content: [] },
            exitCode: 0,
          },
        },
      },
      inspector_run_id: 'run-command-empty-content',
    })

    expect(event).toMatchObject({
      type: 'tool_call',
      subtype: 'completed',
      toolName: 'CodexCommandExec',
      result: {
        success: {
          stdout: '',
          stderr: '',
          exitCode: 0,
        },
      },
    })
  })

  it('normalizes native plan mode deltas as CodexPlan markdown', () => {
    const first = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/plan/delta',
      params: {
        itemId: 'plan-1',
        delta: '# Plan\n\n1. Check settings storage\n',
      },
      inspector_run_id: 'run-plan-delta',
    })
    const second = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/plan/delta',
      params: {
        itemId: 'plan-1',
        delta: '2. Wire the dropdown\n',
      },
      inspector_run_id: 'run-plan-delta',
    })

    expect(first?.type).toBe('tool_call')
    expect(second?.type).toBe('tool_call')
    if (second?.type !== 'tool_call') return
    expect(second).toMatchObject({
      subtype: 'completed',
      toolName: 'CodexPlan',
      toolLabel: 'Plan',
      runId: 'run-plan-delta',
    })
    expect(second.result?.success).toMatchObject({
      markdown: '# Plan\n\n1. Check settings storage\n2. Wire the dropdown\n',
    })

    codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'turn/completed',
      params: { turnId: 'run-plan-delta' },
      inspector_run_id: 'run-plan-delta',
    })
  })

  it('normalizes native plan item completion as a final CodexPlan markdown update', () => {
    const started = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/started',
      params: {
        item: {
          id: 'plan-final',
          type: 'plan',
          text: '',
        },
      },
      inspector_run_id: 'run-plan-final',
    })
    const completed = codexAdapter.normalizeEvent({
      __adapter: 'codex',
      method: 'item/completed',
      params: {
        item: {
          id: 'plan-final',
          type: 'plan',
          text: '1. Pick the page goal\n2. Sketch the first section\n3. Ship the tiny test\n',
        },
      },
      inspector_run_id: 'run-plan-final',
    })

    expect(started).toBeNull()
    expect(completed?.type).toBe('tool_call')
    if (completed?.type !== 'tool_call') return
    expect(completed.result?.success).toMatchObject({
      markdown: '1. Pick the page goal\n2. Sketch the first section\n3. Ship the tiny test\n',
    })
  })
})
