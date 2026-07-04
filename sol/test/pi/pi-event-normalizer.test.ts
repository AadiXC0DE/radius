import test from 'node:test'
import assert from 'node:assert/strict'

import {
  isPiAuthError,
  normalizePiEvent,
  type PiEventNormalizationRun,
} from '../../src/main/lib/pi/pi-event-normalizer.ts'

function createRun(overrides: Partial<PiEventNormalizationRun> = {}): PiEventNormalizationRun {
  return {
    runId: 'pi-run-test',
    assistantTextByKey: new Map(),
    aborted: false,
    ...overrides,
  }
}

test('Pi terminal tool labels keep numbered sed reads in the command lane', () => {
  const command = "nl -ba packages/chat-ui/src/agent-items/SharedInterleavedExploreView.tsx | sed -n '1,120p'"
  const [event] = normalizePiEvent({
    type: 'tool_execution_start',
    toolCallId: 'tool-read',
    toolName: 'Bash',
    args: { command },
  }, createRun())

  assert.equal(event?.type, 'tool_call')
  assert.equal(
    event?.toolLabel.startsWith('Running nl -ba packages/chat-ui/src/agent-items/SharedInterleavedExploreView'),
    true,
  )
  assert.deepEqual(event?.tool, {
    kind: 'terminal',
    protocol: 'bash',
    isExploreLike: false,
    command,
  })
})

test('Pi auth error detection includes invalidated ChatGPT OAuth tokens', () => {
  assert.equal(isPiAuthError('Encountered invalidated oauth token for user, failing request'), true)
  assert.equal(isPiAuthError('provider returned invalid_grant while refreshing oauth'), true)
  assert.equal(isPiAuthError('Your authentication token has been invalidated. Please try signing in again.'), true)
  assert.equal(isPiAuthError('ordinary browser harness target error'), false)
})

test('Pi text deltas hide split memory citation tags and keep later visible text', () => {
  const run = createRun()
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-memory' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'Visible answer.\n<oai-mem-cit',
    },
  }, run)
  const second = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-memory' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'ation><citation_entries></citation_entries><rollout_ids></rollout_ids></oai-mem-citation>\nStill visible.',
    },
  }, run)

  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['Visible answer.\n'])
  assert.deepEqual(second.map((event) => event.type === 'assistant' ? event.text : ''), ['\nStill visible.'])
})

test('Pi text_end snapshots do not emit duplicate assistant deltas', () => {
  const run = createRun()
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-full' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'Do',
    },
  }, run)
  const second = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-full' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'ne',
    },
  }, run)
  const snapshot = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-full',
      content: [{ type: 'text', text: 'Done' }],
    },
    assistantMessageEvent: {
      type: 'text_end',
    },
  }, run)
  const [final] = normalizePiEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'response-full',
      content: [{ type: 'text', text: 'Done' }],
    },
  }, run)

  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['Do'])
  assert.deepEqual(second.map((event) => event.type === 'assistant' ? event.text : ''), ['ne'])
  assert.deepEqual(snapshot, [])
  assert.equal(final?.type, 'assistant')
  assert.equal(final.text, 'Done')
  assert.equal(final.isFinal, true)
})

test('Pi text_start snapshots do not seed duplicate token streams', () => {
  const run = createRun()
  const start = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-start',
      content: [{ type: 'text', text: 'Here’s the current' }],
    },
    assistantMessageEvent: {
      type: 'text_start',
    },
  }, run)
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-start' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'Here',
    },
  }, run)
  const second = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-start' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: '’s',
    },
  }, run)
  const third = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-start' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: ' the current',
    },
  }, run)

  assert.deepEqual(start, [])
  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['Here'])
  assert.deepEqual(second.map((event) => event.type === 'assistant' ? event.text : ''), ['’s'])
  assert.deepEqual(third.map((event) => event.type === 'assistant' ? event.text : ''), [' the current'])
  assert.equal(run.assistantTextByKey.get('response-start'), 'Here’s the current')
})

test('Pi text deltas append repeated prefix tokens without desyncing snapshots', () => {
  const run = createRun()
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-repeated' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'A',
    },
  }, run)
  const repeatedPrefix = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-repeated' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'A',
    },
  }, run)
  const third = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-repeated' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'B',
    },
  }, run)
  const textEnd = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-repeated',
      content: [{ type: 'text', text: 'AAB' }],
    },
    assistantMessageEvent: {
      type: 'text_end',
    },
  }, run)

  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['A'])
  assert.deepEqual(repeatedPrefix.map((event) => event.type === 'assistant' ? event.text : ''), ['A'])
  assert.deepEqual(third.map((event) => event.type === 'assistant' ? event.text : ''), ['B'])
  assert.deepEqual(textEnd, [])
  assert.equal(run.assistantTextByKey.get('response-repeated'), 'AAB')
})

test('Pi text updates emit only the suffix when a cumulative snapshot arrives', () => {
  const run = createRun()
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-snapshot' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'Do',
    },
  }, run)
  const second = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-snapshot',
      content: [{ type: 'text', text: 'Done' }],
    },
  }, run)
  const repeated = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-snapshot',
      content: [{ type: 'text', text: 'Done' }],
    },
  }, run)

  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['Do'])
  assert.deepEqual(second.map((event) => event.type === 'assistant' ? event.text : ''), ['ne'])
  assert.deepEqual(repeated, [])
})

test('Pi diverged text snapshots emit a canonical replacement', () => {
  const run = createRun()
  const first = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-diverged' },
    assistantMessageEvent: {
      type: 'text_delta',
      delta: 'Draft answer',
    },
  }, run)
  const replacement = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-diverged',
      content: [{ type: 'text', text: 'Rewritten answer' }],
    },
  }, run)

  assert.deepEqual(first.map((event) => event.type === 'assistant' ? event.text : ''), ['Draft answer'])
  assert.deepEqual(replacement.map((event) => event.type === 'assistant' ? event.text : ''), ['Rewritten answer'])
  assert.deepEqual(replacement.map((event) => event.type === 'assistant' ? event.modelCallId : ''), ['response-diverged'])
  assert.deepEqual(replacement.map((event) => event.type === 'assistant' ? event.isFinal : false), [true])
  assert.equal(run.assistantTextByKey.get('response-diverged'), 'Rewritten answer')
})

test('Pi text streams are keyed by contentIndex within a response', () => {
  const run = createRun()
  const firstBlock = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-blocks' },
    assistantMessageEvent: {
      type: 'text_delta',
      contentIndex: 0,
      delta: 'First block.',
    },
  }, run)
  const secondBlock = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-blocks' },
    assistantMessageEvent: {
      type: 'text_delta',
      contentIndex: 2,
      delta: 'Second block.',
    },
  }, run)
  const firstTextEnd = normalizePiEvent({
    type: 'message_update',
    message: {
      role: 'assistant',
      responseId: 'response-blocks',
      content: [
        { type: 'text', text: 'First block.' },
        { type: 'toolCall', id: 'tool-1', name: 'read', arguments: {} },
        { type: 'text', text: 'Second block.' },
      ],
    },
    assistantMessageEvent: {
      type: 'text_end',
      contentIndex: 0,
      content: 'First block.',
    },
  }, run)
  const final = normalizePiEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'response-blocks',
      content: [
        { type: 'text', text: 'First block.' },
        { type: 'toolCall', id: 'tool-1', name: 'read', arguments: {} },
        { type: 'text', text: 'Second block.' },
      ],
    },
  }, run)

  assert.deepEqual(firstBlock.map((event) => event.type === 'assistant' ? event.text : ''), ['First block.'])
  assert.deepEqual(firstBlock.map((event) => event.type === 'assistant' ? event.modelCallId : ''), ['response-blocks:content:0'])
  assert.deepEqual(secondBlock.map((event) => event.type === 'assistant' ? event.text : ''), ['Second block.'])
  assert.deepEqual(secondBlock.map((event) => event.type === 'assistant' ? event.modelCallId : ''), ['response-blocks:content:2'])
  assert.deepEqual(firstTextEnd, [])
  assert.equal(run.assistantTextByKey.get('response-blocks:content:0'), 'First block.')
  assert.equal(run.assistantTextByKey.get('response-blocks:content:2'), 'Second block.')
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.modelCallId : ''), [
    'response-blocks:content:0',
    'response-blocks:content:2',
  ])
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.text : ''), [
    'First block.',
    'Second block.',
  ])
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.isFinal : false), [true, true])
})

test('Pi final message preserves streamed contentIndex when final text indices collapse', () => {
  const run = createRun()
  const streamed = normalizePiEvent({
    type: 'message_update',
    message: { role: 'assistant', responseId: 'response-collapsed' },
    assistantMessageEvent: {
      type: 'text_delta',
      contentIndex: 2,
      delta: 'Collapsed final text.',
    },
  }, run)
  const final = normalizePiEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'response-collapsed',
      content: [
        { type: 'text', text: 'Collapsed final text.' },
      ],
    },
  }, run)

  assert.deepEqual(streamed.map((event) => event.type === 'assistant' ? event.modelCallId : ''), [
    'response-collapsed:content:2',
  ])
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.modelCallId : ''), [
    'response-collapsed:content:2',
  ])
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.text : ''), [
    'Collapsed final text.',
  ])
  assert.deepEqual(final.map((event) => event.type === 'assistant' ? event.isFinal : false), [true])
})

test('Pi terminal tool labels keep generic copy only when no command is available', () => {
  const [event] = normalizePiEvent({
    type: 'tool_execution_start',
    toolCallId: 'tool-empty',
    toolName: 'Bash',
    args: {},
  }, createRun())

  assert.equal(event?.type, 'tool_call')
  assert.equal(event?.toolLabel, 'Running command')
})

test('Pi edit tool start carries path args while end carries only result details', () => {
  const run = createRun()
  const [started] = normalizePiEvent({
    type: 'tool_execution_start',
    toolCallId: 'edit-1',
    toolName: 'edit',
    args: {
      path: 'src/app.ts',
      edits: [{ oldText: 'old', newText: 'new' }],
    },
  }, run)
  const [completed] = normalizePiEvent({
    type: 'tool_execution_end',
    toolCallId: 'edit-1',
    toolName: 'edit',
    result: {
      content: [{ type: 'text', text: 'Successfully replaced 1 block(s) in src/app.ts.' }],
      details: {
        diff: '@@\n-old\n+new\n',
        firstChangedLine: 12,
      },
    },
    isError: false,
  }, run)

  assert.equal(started?.type, 'tool_call')
  assert.equal(started.subtype, 'started')
  assert.equal(started.toolName, 'edit')
  assert.equal(started.toolLabel, 'Editing src/app.ts')
  assert.deepEqual(started.args, {
    path: 'src/app.ts',
    edits: [{ oldText: 'old', newText: 'new' }],
  })
  assert.deepEqual(started.tool, {
    kind: 'edit',
    protocol: 'native',
    isExploreLike: false,
  })

  assert.equal(completed?.type, 'tool_call')
  assert.equal(completed.subtype, 'completed')
  assert.equal(completed.toolName, 'edit')
  assert.equal(completed.args, undefined)
  assert.deepEqual(completed.result, {
    success: {
      content: [{ type: 'text', text: 'Successfully replaced 1 block(s) in src/app.ts.' }],
      details: {
        diff: '@@\n-old\n+new\n',
        firstChangedLine: 12,
      },
    },
  })
})

test('Pi browser harness tools keep native labels and structured results', () => {
  const [event] = normalizePiEvent({
    type: 'tool_execution_end',
    toolCallId: 'browser-run',
    toolName: 'browser_run',
    args: {
      code: 'return page.text()',
    },
    result: {
      content: [{ type: 'text', text: '{ "ok": true }' }],
      details: {
        ok: true,
        tab: {
          id: 7,
          webContentsId: 7,
          targetId: 'wc:7',
          browserTabId: '12',
          url: 'https://x.com/home',
          title: 'X',
        },
        result: {
          status: 'Button clicked by harness',
          clicked: true,
        },
      },
    },
    isError: false,
  }, createRun())

  assert.equal(event?.type, 'tool_call')
  assert.equal(event.subtype, 'completed')
  assert.equal(event.toolName, 'browser_run')
  assert.equal(event.toolLabel, 'Using the browser')
  assert.deepEqual(event.tool, {
    kind: 'browser',
    protocol: 'native',
    isExploreLike: false,
    browser: {
      action: 'interact',
      target: {
        id: 7,
        webContentsId: 7,
        targetId: 'wc:7',
        browserTabId: '12',
        url: 'https://x.com/home',
        title: 'X',
        host: 'x.com',
        label: 'x.com',
      },
    },
  })
  assert.deepEqual(event.result, {
    success: {
      content: [{ type: 'text', text: '{ "ok": true }' }],
      details: {
        ok: true,
        tab: {
          id: 7,
          webContentsId: 7,
          targetId: 'wc:7',
          browserTabId: '12',
          url: 'https://x.com/home',
          title: 'X',
        },
        result: {
          status: 'Button clicked by harness',
          clicked: true,
        },
      },
    },
  })
})

test('Pi provider transport failures are visible but non-terminal system notices', () => {
  const [event] = normalizePiEvent({
    type: 'message',
    message: {
      role: 'assistant',
      stopReason: 'error',
      errorMessage: 'WebSocket closed 1000',
      diagnostics: [{
        type: 'provider_transport_failure',
        error: { message: 'WebSocket closed 1000' },
        details: {
          phase: 'after_message_stream_start',
          eventsEmitted: true,
        },
      }],
      content: [{ type: 'thinking', thinking: '' }],
    },
  }, createRun())

  assert.equal(event?.type, 'system')
  assert.equal(event.level, 'warning')
  assert.match(event.message, /Provider stream disconnected/)
  assert.match(event.message, /keeping the Pi run alive/)
})

test('Pi provider request errors surface instead of disappearing', () => {
  const [event] = normalizePiEvent({
    type: 'message',
    message: {
      role: 'assistant',
      stopReason: 'error',
      errorMessage: 'Codex error: invalid image_url',
      content: [],
    },
  }, createRun())

  assert.equal(event?.type, 'system')
  assert.equal(event.level, 'warning')
  assert.match(event.message, /Provider request failed/)
  assert.match(event.message, /invalid image_url/)
})

test('Pi agent_end provider errors fail the turn instead of disappearing', () => {
  const events = normalizePiEvent({
    type: 'agent_end',
    messages: [{
      role: 'assistant',
      stopReason: 'error',
      errorMessage: 'Your authentication token has been invalidated. Please try signing in again.',
      content: [],
      diagnostics: [{
        type: 'provider_transport_failure',
        error: { message: 'Received network error or non-101 status code.' },
      }],
    }],
  }, createRun())

  assert.equal(events.length, 2)
  const [error, result] = events
  assert.equal(error?.type, 'error')
  assert.match(error.message, /authentication token has been invalidated/)
  assert.equal(result?.type, 'result')
  assert.equal(result.exitCode, 1)
})

test('Pi browser navigate tool gets the browser navigation label', () => {
  const [event] = normalizePiEvent({
    type: 'tool_execution_start',
    toolCallId: 'browser-navigate',
    toolName: 'browser_navigate',
    args: {
      url: 'https://example.com/',
    },
  }, createRun())

  assert.equal(event?.type, 'tool_call')
  assert.equal(event.subtype, 'started')
  assert.equal(event.toolName, 'browser_navigate')
  assert.equal(event.toolLabel, 'Navigating browser')
  assert.deepEqual(event.tool, {
    kind: 'browser',
    protocol: 'native',
    isExploreLike: false,
    browser: {
      action: 'navigate',
      target: {
        url: 'https://example.com/',
        host: 'example.com',
        label: 'example.com',
      },
    },
  })
})

test('Pi web_search gets Codex-style web search metadata and results', () => {
  const [started] = normalizePiEvent({
    type: 'tool_execution_start',
    toolCallId: 'search-1',
    toolName: 'web_search',
    args: {
      query: 'latest OpenAI web search docs',
    },
  }, createRun())

  assert.equal(started?.type, 'tool_call')
  assert.equal(started.subtype, 'started')
  assert.equal(started.toolName, 'web_search')
  assert.equal(started.toolLabel, 'Searching web for "latest OpenAI web search docs"')
  assert.deepEqual(started.tool, {
    kind: 'search',
    protocol: 'web',
    isExploreLike: true,
  })

  const [completed] = normalizePiEvent({
    type: 'tool_execution_end',
    toolCallId: 'search-1',
    toolName: 'web_search',
    args: {
      query: 'latest OpenAI web search docs',
    },
    result: {
      content: [{ type: 'text', text: '{"results":[]}' }],
      details: {
        query: 'latest OpenAI web search docs',
        results: [
          {
            title: 'Web search',
            url: 'https://developers.openai.com/api/docs/guides/tools-web-search',
            snippet: 'Use hosted web_search in Responses.',
          },
        ],
        total_results: 1,
      },
    },
  }, createRun())

  assert.equal(completed?.type, 'tool_call')
  assert.equal(completed.subtype, 'completed')
  assert.deepEqual(completed.result, {
    success: {
      query: 'latest OpenAI web search docs',
      results: [
        {
          title: 'Web search',
          url: 'https://developers.openai.com/api/docs/guides/tools-web-search',
          snippet: 'Use hosted web_search in Responses.',
        },
      ],
      total_results: 1,
    },
  })
})

test('Pi browser harness active and legacy tools get native labels and redact typed text', () => {
  const expectedLabels = new Map([
    ['browser_observe', 'Observing browser'],
    ['browser_screenshot', 'Taking browser screenshot'],
    ['browser_visible_dom', 'Reading visible browser DOM'],
    ['browser_tabs', 'Listing browser tabs'],
    ['browser_claim_tab', 'Claiming browser tab'],
    ['browser_click', 'Clicking browser'],
    ['browser_double_click', 'Double-clicking browser'],
    ['browser_copy', 'Copying from browser'],
    ['browser_paste', 'Pasting into browser'],
    ['browser_move', 'Moving browser mouse'],
    ['browser_drag', 'Dragging in browser'],
    ['browser_type', 'Typing in browser'],
    ['browser_keypress', 'Pressing browser key'],
    ['browser_scroll', 'Scrolling browser'],
    ['browser_clipboard_read_text', 'Reading browser clipboard'],
    ['browser_clipboard_write_text', 'Writing browser clipboard'],
    ['browser_clipboard_read', 'Reading browser clipboard'],
    ['browser_clipboard_write', 'Writing browser clipboard'],
    ['browser_dom_click', 'Clicking browser DOM node'],
    ['browser_dom_double_click', 'Double-clicking browser DOM node'],
    ['browser_dom_scroll', 'Scrolling browser DOM node'],
    ['browser_dom_keypress', 'Pressing browser DOM key'],
    ['browser_dom_type', 'Typing in browser DOM'],
    ['browser_wait', 'Waiting for browser'],
  ])

  for (const [toolName, label] of expectedLabels) {
    const [event] = normalizePiEvent({
      type: 'tool_execution_start',
      toolCallId: toolName,
      toolName,
      args: toolName === 'browser_type' || toolName === 'browser_clipboard_write_text' || toolName === 'browser_dom_type'
        ? { text: 'super-secret' }
        : toolName === 'browser_clipboard_write'
          ? { items: [{ entries: [{ mime_type: 'text/plain', text: 'super-secret' }, { mimeType: 'image/png', base64: 'YWJjZGVm' }] }] }
        : toolName === 'browser_click'
          ? { x: 12, y: 34 }
          : {},
    }, createRun())

    assert.equal(event?.type, 'tool_call')
    assert.equal(event.toolName, toolName)
    assert.equal(event.toolLabel, label)
    assert.ok(event.tool)
    assert.equal(event.tool.protocol, 'native')
    if (toolName === 'browser_type' || toolName === 'browser_clipboard_write_text' || toolName === 'browser_dom_type') {
      assert.deepEqual(event.args, { text: '[redacted 12 chars]' })
      assert.equal(JSON.stringify(event.raw).includes('super-secret'), false)
    }
    if (toolName === 'browser_clipboard_write') {
      assert.equal(JSON.stringify(event.args).includes('super-secret'), false)
      assert.equal(JSON.stringify(event.args).includes('YWJjZGVm'), false)
      assert.equal(JSON.stringify(event.raw).includes('super-secret'), false)
    }
  }
})

test('Pi plan mode keeps prose as assistant text and streams proposed_plan as a plan document', () => {
  const run = createRun({ chatMode: 'plan' })
  const [intro] = normalizePiEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: 'I will inspect the current wiring first.\n' },
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [],
    },
  }, run)

  assert.equal(intro?.type, 'assistant')
  assert.equal(intro?.text, 'I will inspect the current wiring first.\n')

  const [firstPlan] = normalizePiEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '<proposed_plan>\n# Plan\n\n1. Inspect the reducer\n' },
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [],
    },
  }, run)

  assert.equal(firstPlan?.type, 'tool_call')
  assert.equal(firstPlan?.subtype, 'completed')
  assert.equal(firstPlan?.toolName, 'CodexPlan')
  assert.equal(firstPlan?.toolLabel, 'Plan')
  assert.equal(firstPlan?.callId, 'pi-plan-pi-run-test-plan-response')
  assert.deepEqual(firstPlan?.result, {
    success: {
      markdown: '# Plan\n\n1. Inspect the reducer\n',
      title: 'Plan',
    },
  })

  const [secondPlan] = normalizePiEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '2. Wire Pi plan mode\n</proposed_plan>\n' },
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [],
    },
  }, run)

  assert.equal(secondPlan?.type, 'tool_call')
  assert.equal(secondPlan?.toolName, 'CodexPlan')
  assert.deepEqual(secondPlan?.result, {
    success: {
      markdown: '# Plan\n\n1. Inspect the reducer\n2. Wire Pi plan mode\n',
      title: 'Plan',
    },
  })
})

test('Pi plan mode buffers split proposed_plan tags before streaming the plan', () => {
  const run = createRun({ chatMode: 'plan' })
  const first = normalizePiEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '<proposed' },
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [],
    },
  }, run)

  assert.deepEqual(first, [])

  const [event] = normalizePiEvent({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '_plan>\n# Plan\n' },
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [],
    },
  }, run)

  assert.equal(event?.type, 'tool_call')
  assert.equal(event?.toolName, 'CodexPlan')
  assert.deepEqual(event?.result, {
    success: {
      markdown: '# Plan\n',
      title: 'Plan',
    },
  })
})

test('Pi plan mode final assistant messages extract proposed_plan as the same plan document', () => {
  const run = createRun({ chatMode: 'plan' })
  const events = normalizePiEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [
        {
          type: 'text',
          text: 'I will use read-only checks.\n<proposed_plan>\n# Plan\n\n1. Inspect the reducer\n2. Wire Pi plan mode\n</proposed_plan>\n',
        },
      ],
    },
  }, run)

  const assistant = events.find((event) => event.type === 'assistant')
  const plan = events.find((event) => event.type === 'tool_call')

  assert.equal(assistant?.type, 'assistant')
  assert.equal(assistant.text, 'I will use read-only checks.\n')
  assert.equal(plan?.type, 'tool_call')
  assert.equal(plan.toolName, 'CodexPlan')
  assert.equal(plan.callId, 'pi-plan-pi-run-test-plan-response')
  assert.deepEqual(plan.result, {
    success: {
      markdown: '# Plan\n\n1. Inspect the reducer\n2. Wire Pi plan mode\n',
      title: 'Plan',
    },
  })
})

test('Pi plan mode can extract a final proposed_plan from agent_end', () => {
  const run = createRun({ chatMode: 'plan' })
  const events = normalizePiEvent({
    type: 'agent_end',
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [
        {
          type: 'text',
          text: '<proposed_plan>\n# Plan\n\n1. Finalize from agent end\n</proposed_plan>\n',
        },
      ],
    },
  }, run)

  const plan = events[0]
  const result = events[1]

  assert.equal(plan?.type, 'tool_call')
  if (plan?.type !== 'tool_call') assert.fail('expected plan tool event')
  assert.equal(plan.toolName, 'CodexPlan')
  assert.deepEqual(plan.result, {
    success: {
      markdown: '# Plan\n\n1. Finalize from agent end\n',
      title: 'Plan',
    },
  })
  assert.equal(result?.type, 'result')
  if (result?.type !== 'result') assert.fail('expected result event')
  assert.equal(result.exitCode, 0)
})

test('Pi plan mode does not duplicate final plan events when agent_end repeats message_end text', () => {
  const run = createRun({ chatMode: 'plan' })
  const message = {
    role: 'assistant',
    responseId: 'plan-response',
    content: [
      {
        type: 'text',
        text: 'I will use read-only checks.\n<proposed_plan>\n# Plan\n\n1. Inspect the reducer\n</proposed_plan>\n',
      },
    ],
  }

  const messageEndEvents = normalizePiEvent({
    type: 'message_end',
    message,
  }, run)
  assert.equal(messageEndEvents.some((event) => event.type === 'tool_call'), true)

  const agentEndEvents = normalizePiEvent({
    type: 'agent_end',
    message,
  }, run)

  assert.equal(agentEndEvents.length, 1)
  const [result] = agentEndEvents
  assert.equal(result?.type, 'result')
  if (result?.type !== 'result') assert.fail('expected result event')
  assert.equal(result.exitCode, 0)
})

test('Pi plan mode without a proposed_plan block remains normal assistant text', () => {
  const run = createRun({ chatMode: 'plan' })
  const [event] = normalizePiEvent({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'plan-response',
      content: [
        {
          type: 'text',
          text: 'I am still checking the repository shape.\n',
        },
      ],
    },
  }, run)

  assert.equal(event?.type, 'assistant')
  assert.equal(event.text, 'I am still checking the repository shape.\n')
  assert.equal(event.isFinal, true)
})

test('Pi compaction start/end pair shares a callId and reports summarized tokens', () => {
  const run = createRun()

  const [startEvent] = normalizePiEvent({
    type: 'compaction_start',
    reason: 'threshold',
  }, run)
  assert.equal(startEvent?.type, 'tool_call')
  if (startEvent?.type !== 'tool_call') assert.fail('expected tool_call event')
  assert.equal(startEvent.subtype, 'started')
  assert.equal(startEvent.toolName, 'PiCompaction')
  assert.equal(startEvent.toolLabel, 'Compacting context')

  const [endEvent] = normalizePiEvent({
    type: 'compaction_end',
    reason: 'threshold',
    result: { summary: 'summary text', firstKeptEntryId: 'entry-1', tokensBefore: 248_000 },
    aborted: false,
    willRetry: false,
  }, run)
  assert.equal(endEvent?.type, 'tool_call')
  if (endEvent?.type !== 'tool_call') assert.fail('expected tool_call event')
  assert.equal(endEvent.subtype, 'completed')
  assert.equal(endEvent.callId, startEvent.callId)
  assert.equal(endEvent.toolLabel, 'Compacted context')
  const success = (endEvent.result as { success?: { markdown?: string } } | undefined)?.success
  assert.equal(success?.markdown, 'Summarized ~248K tokens of earlier conversation to free up context.')
})

test('Pi overflow compaction start uses the recovery label', () => {
  const [event] = normalizePiEvent({
    type: 'compaction_start',
    reason: 'overflow',
  }, createRun())
  assert.equal(event?.type, 'tool_call')
  if (event?.type !== 'tool_call') assert.fail('expected tool_call event')
  assert.equal(event.toolLabel, 'Compacting context to recover from the context limit')
})

test('Pi compaction failure renders a cancelled row with the error message', () => {
  const run = createRun()
  normalizePiEvent({ type: 'compaction_start', reason: 'overflow' }, run)

  const [event] = normalizePiEvent({
    type: 'compaction_end',
    reason: 'overflow',
    result: undefined,
    aborted: false,
    willRetry: false,
    errorMessage: 'Context overflow recovery failed after one compact-and-retry attempt.',
  }, run)
  assert.equal(event?.type, 'tool_call')
  if (event?.type !== 'tool_call') assert.fail('expected tool_call event')
  assert.equal(event.subtype, 'cancelled')
  assert.equal(event.toolLabel, 'Context compaction failed')
  assert.equal(
    (event.result as { error?: string } | undefined)?.error,
    'Context overflow recovery failed after one compact-and-retry attempt.',
  )
})

test('Pi sequential compactions get distinct callIds', () => {
  const run = createRun()
  const [first] = normalizePiEvent({ type: 'compaction_start', reason: 'threshold' }, run)
  normalizePiEvent({
    type: 'compaction_end',
    reason: 'threshold',
    result: { summary: 's', firstKeptEntryId: 'e', tokensBefore: 100 },
    aborted: false,
    willRetry: false,
  }, run)
  const [second] = normalizePiEvent({ type: 'compaction_start', reason: 'threshold' }, run)
  if (first?.type !== 'tool_call' || second?.type !== 'tool_call') assert.fail('expected tool_call events')
  assert.notEqual(second.callId, first.callId)
})
