import { describe, expect, it } from 'vitest'

import type { AgentRunEntry } from '@inspector/chat-core'
import { buildChatTurnRestorationSource } from '@inspector/chat-core'
import {
  buildChatTurnLayoutPlan,
  getCachedChatTurnLayoutPlanFromSource,
  invalidateChatTurnLayoutCaches,
  layoutChatFileSummaryHeight,
  layoutChatUserMessageHeight,
  layoutChatMarkdownHeight,
  resolveInlineChatTranscriptRowWidth,
  type ChatTextMeasurer,
} from '../chatTurnDeterministicLayout'

const deterministicMeasurer: ChatTextMeasurer = {
  measure(text, font) {
    const size = Number(font.match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 14)
    return Array.from(text).reduce((width, character) => (
      width + (character === 'W' ? size : character === 'i' ? size * 0.25 : size * 0.5)
    ), 0)
  },
}

function assistantRun(text: string): AgentRunEntry {
  return {
    key: 'run',
    runId: 'run',
    turnIndex: 1,
    items: [{
      kind: 'assistant',
      key: 'assistant',
      runId: 'run',
      segmentId: 'assistant',
      text,
      isFinal: true,
    }],
  }
}

describe('deterministic chat turn layout', () => {
  it.each([320, 640])('keeps truncated reconnect rows at 28px at %ipx width', (width) => {
    const run: AgentRunEntry = {
      key: 'run', runId: 'run', turnIndex: 1,
      items: ['Reconnecting… 1/5', 'Reconnecting to the provider… '.repeat(12)].map((message, index) => ({
        kind: 'system', key: `reconnect-${index}`, runId: 'run', level: 'info',
        display: 'status', presentation: 'reconnecting', message,
      })),
    }
    const layout = buildChatTurnLayoutPlan([run], width, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const work = layout.blocks.find((block) => block.kind === 'work')
    expect(work?.workSegmentHeights).toEqual([28, 28])
    expect(work?.height).toBe(40 + 2 * 28)
  })

  it('uses the same width and font-aware compiler for restored and rich turns', () => {
    const run = assistantRun('## Result\n\n' + 'WWWW wide words and iii narrow words. '.repeat(25) + '\n\n| File | Change |\n|---|---|\n| one | two |')
    run.items.unshift(
      { kind: 'thinking', key: 'work', text: 'Hidden work '.repeat(10_000), isComplete: true },
      ...Array.from({ length: 4 }, (_, index) => ({
        kind: 'system' as const, key: `reconnect-${index}`, level: 'info' as const,
        display: 'status' as const, presentation: 'reconnecting' as const, message: 'Reconnecting…',
      })),
    )
    const source = buildChatTurnRestorationSource([run])!
    source.fileSummaryCounts = [6]
    source.orderedBlocks.push({ kind: 'file-summary', blockIndex: 0 })
    const options = { measurer: deterministicMeasurer, fontFamily: 'Test Sans', monoFontFamily: 'Test Mono' }
    for (const width of [360, 640, 800, 1_200]) {
      for (const includeAgentRunActions of [true, false]) {
        const restored = getCachedChatTurnLayoutPlanFromSource(source, width, { ...options, includeAgentRunActions })
        const rich = buildChatTurnLayoutPlan([run], width, { ...options, includeAgentRunActions })
        expect(restored.height).toBe(rich.height + layoutChatFileSummaryHeight(6))
        expect(restored.blocks[0].height).toBe(152)
        expect(restored.blocks.at(-1)?.height).toBe(222)
      }
    }
    const narrow = getCachedChatTurnLayoutPlanFromSource(source, 360, options)
    expect(getCachedChatTurnLayoutPlanFromSource(source, 360, options)).toBe(narrow)
    expect(getCachedChatTurnLayoutPlanFromSource(source, 800, options).height).toBeLessThan(narrow.height)
    invalidateChatTurnLayoutCaches()
    expect(getCachedChatTurnLayoutPlanFromSource(source, 360, options)).not.toBe(narrow)
  })
  it.each([
    [1, 111],
    [2, 148],
    [3, 185],
    [4, 222],
    [5, 222],
  ])('matches the rendered collapsed file summary height for %i edited files', (fileCount, expectedHeight) => {
    expect(layoutChatFileSummaryHeight(fileCount)).toBe(expectedHeight)
  })

  it('uses measured glyph widths instead of character-count estimates', () => {
    const wide = layoutChatMarkdownHeight('WWWW WWWW WWWW', 60, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const narrow = layoutChatMarkdownHeight('iiii iiii iiii', 60, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    expect(wide).toBeGreaterThan(narrow)
  })

  it('collapses adjacent markdown margins like the browser layout', () => {
    const height = layoutChatMarkdownHeight('Before\n\n- one\n- two\n\nAfter', 500, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })

    expect(height).toBe(107)
  })

  it('merges consecutive code-led paragraphs into the renderer inline flow', () => {
    const height = layoutChatMarkdownHeight(
      'Before\n\n`first code line`\n\n`second code line`\n\nAfter',
      500,
      {
        measurer: deterministicMeasurer,
        fontFamily: 'Test Sans',
        monoFontFamily: 'Test Mono',
      },
    )

    expect(height).toBe(79)
  })

  it('produces stable width-keyed geometry with the action row included', () => {
    const text = 'A response that wraps over several words. '.repeat(8)
    const first = buildChatTurnLayoutPlan([assistantRun(text)], 240, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
      monoFontFamily: 'Test Mono',
    })
    const second = buildChatTurnLayoutPlan([assistantRun(text)], 240, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
      monoFontFamily: 'Test Mono',
    })
    const withoutActions = buildChatTurnLayoutPlan([assistantRun(text)], 240, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
      monoFontFamily: 'Test Mono',
      includeAgentRunActions: false,
    })
    expect(second).toEqual(first)
    expect(first.height - withoutActions.height).toBe(40)
  })

  it('uses the real capped transcript width instead of the outer scroll viewport', () => {
    expect(resolveInlineChatTranscriptRowWidth(1_048)).toBe(768)
    expect(resolveInlineChatTranscriptRowWidth(640)).toBe(608)

    const text = 'WWWW '.repeat(100)
    const wideViewport = buildChatTurnLayoutPlan([assistantRun(text)], 1_048, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const cappedViewport = buildChatTurnLayoutPlan([assistantRun(text)], 800, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    expect(wideViewport).toEqual(cappedViewport)
  })

  it('includes the always-present user action row and attachment stack', () => {
    const oneLine = layoutChatUserMessageHeight({ text: 'hello' }, 1_048, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const steering = layoutChatUserMessageHeight({ text: 'hello' }, 1_048, {
      intraTurn: true,
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const oneAttachment = layoutChatUserMessageHeight({ text: 'hello', attachments: [{}] }, 1_048, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const attachmentStack = layoutChatUserMessageHeight({ text: 'hello', attachments: [{}, {}] }, 1_048, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })

    expect(oneLine).toBe(80)
    expect(steering).toBe(82)
    expect(oneAttachment - oneLine).toBe(67)
    expect(attachmentStack - oneLine).toBe(126)
  })

  it('measures the rendered text inside HTML-backed user messages', () => {
    const htmlBacked = layoutChatUserMessageHeight({
      text: '<p>hello</p>',
      contentAsHTML: true,
      imageAttachments: [{}],
    }, 200, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const renderedTextOnly = layoutChatUserMessageHeight({
      text: 'hello',
      imageAttachments: [{}],
    }, 200, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })

    expect(htmlBacked).toBe(renderedTextOnly)
  })

  it.each(['user', 'question-answer'])('keeps completed work collapsed and reserves only visible %s steering status', (steeringSource) => {
    const baseRun: AgentRunEntry = {
      key: 'run',
      runId: 'run',
      turnIndex: 1,
      items: [
        {
          kind: 'thinking',
          key: 'thinking',
          runId: 'run',
          text: 'WWWW '.repeat(80),
          isComplete: true,
        },
        {
          kind: 'system',
          key: 'steer',
          runId: 'run',
          level: 'info',
          display: 'status',
          presentation: 'steering',
          message: 'Steered conversation',
          details: { steeringSource },
        },
      ],
    }
    const collapsed = buildChatTurnLayoutPlan([baseRun], 260, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const failed = buildChatTurnLayoutPlan([{
      ...baseRun,
      items: [
        ...baseRun.items,
        { kind: 'error', key: 'error', runId: 'run', message: 'Failed' },
      ],
    }], 260, {
      measurer: deterministicMeasurer,
      fontFamily: 'Test Sans',
    })
    const withoutSteering = buildChatTurnLayoutPlan([{ ...baseRun, items: baseRun.items.slice(0, 1) }], 260, {
      measurer: deterministicMeasurer, fontFamily: 'Test Sans',
    })
    if (steeringSource === 'question-answer') expect(collapsed.height).toBe(withoutSteering.height)
    else expect(collapsed.height).toBeGreaterThan(withoutSteering.height)
    expect(collapsed.blocks[0]?.workSegmentHeights?.at(-1)).toBe(steeringSource === 'question-answer' ? 0 : 28)
    expect(failed.height).toBeGreaterThan(collapsed.height)
    expect(collapsed.blocks[0]?.workBodyHeight).toBeGreaterThan(0)
  })
})
