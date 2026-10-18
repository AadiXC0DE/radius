import { describe, expect, it } from 'vitest'
import {
  buildChatTurnRenderManifest,
  buildChatTurnRestorationSource,
  type AgentRunEntry,
  type ChatTurnRenderManifest,
  type ChatTurnRenderSource,
} from '@inspector/chat-core'
import { buildChatTurnLayoutPlan, buildChatTurnLayoutPlanFromSource, type ChatTurnLayoutPlan } from '../chatTurnDeterministicLayout'
import { resolveChatTurnSteeringPresentation } from '../chatTurnSteeringPresentation'

const answer = { questionReplies: [{}] }
const ordinary = {}

function fixture(sources: Array<string | undefined>, withWork: boolean): AgentRunEntry {
  return {
    key: 'run', runId: 'run', turnIndex: 0,
    items: [
      ...(withWork ? [{ kind: 'thinking' as const, key: 'work', text: 'Working', isComplete: true }] : []),
      ...sources.map((source, index) => ({
        kind: 'system' as const, key: `steer-${index}`, level: 'info' as const,
        message: 'Steered conversation', display: 'status' as const, presentation: 'steering' as const,
        ...(source === undefined ? {} : { details: { steeringSource: source } }),
      })),
      { kind: 'assistant', key: 'final', runId: 'run', segmentId: 'final', text: 'Finished.', isFinal: true },
    ],
  }
}

describe('legacy question-answer steering presentation', () => {
  it.each([false, true])('matches restored and rich geometry with work=%s', (withWork) => {
    for (const width of [320, 760]) {
      for (const entries of [[answer], [answer, ordinary, answer]]) {
        const legacy = fixture(entries.map(() => undefined), withWork)
        const tagged = fixture(entries.map((entry) => entry === answer ? 'question-answer' : 'user'), withWork)
        const expected = buildChatTurnLayoutPlan([tagged], width)
        const rich = resolveChatTurnSteeringPresentation(legacy, entries)
        expect(buildChatTurnLayoutPlan([rich], width)).toEqual(expected)
        const legacyManifest = buildChatTurnRenderManifest([legacy])
        for (const retainSource of [true, false]) {
          const pending: AgentRunEntry = { ...legacy, items: [{
            kind: 'system', key: 'pending', level: 'info', message: 'Loading',
            details: {
              projectionPending: true,
              projectionPendingRenderManifest: legacyManifest,
              projectionPendingLayoutPlan: buildChatTurnLayoutPlan([legacy], width),
              ...(retainSource ? { projectionPendingRenderSource: buildChatTurnRestorationSource([legacy]) } : {}),
            },
          }] }
          const restored = resolveChatTurnSteeringPresentation(pending, entries).items[0]
          if (restored.kind !== 'system') throw new Error('Expected pending status')
          const details = restored.details!
          const manifest = details.projectionPendingRenderManifest as ChatTurnRenderManifest
          expect(manifest.workBlocks[0].itemCount).toBe(buildChatTurnRenderManifest([tagged]).workBlocks[0].itemCount)
          expect(manifest.workBlocks[0].pinnedStatusBlocks).toHaveLength(entries.filter((entry) => entry === ordinary).length)
          expect(details.projectionPendingLayoutPlan as ChatTurnLayoutPlan).toEqual(expected)
          if (retainSource) {
            const restoredPlan = buildChatTurnLayoutPlanFromSource(details.projectionPendingRenderSource as ChatTurnRenderSource, width)
            expect(restoredPlan.height).toBe(expected.height)
            expect(restoredPlan.blocks[0].workSegmentHeights).toEqual(expected.blocks[0].workSegmentHeights)
          }
          // Re-resolving must not subtract a status/header for a second time.
          expect(resolveChatTurnSteeringPresentation({ ...pending, items: [restored] }, entries).items).toEqual([restored])
        }
      }
    }
  })

  it('preserves explicit user tags even when a corresponding bubble looks like an answer', () => {
    const run = fixture(['user', 'question-answer', undefined], false)
    const entries = [answer, ordinary, ordinary]
    expect(resolveChatTurnSteeringPresentation(run, entries)).toBe(run)
    const source = buildChatTurnRestorationSource([run])!
    const manifest = buildChatTurnRenderManifest([run])
    expect(source.workBlocks[0].segments[0]).toMatchObject({ steeringSource: 'user' })
    expect(manifest.workBlocks[0].segments[0]).toMatchObject({ steeringSource: 'user' })
    const pending: AgentRunEntry = { ...run, items: [{
      kind: 'system', key: 'pending', level: 'info', message: 'Loading', details: {
        projectionPending: true, projectionPendingRenderSource: source,
        projectionPendingRenderManifest: manifest, projectionPendingLayoutPlan: buildChatTurnLayoutPlan([run], 760),
      },
    }] }
    expect(resolveChatTurnSteeringPresentation(pending, entries)).toEqual(pending)
  })

  it('reclassifies fresh input when question metadata arrives without mutating cached geometry', () => {
    const run = fixture([undefined], false)
    const original = JSON.stringify(run)
    expect(resolveChatTurnSteeringPresentation(run, [ordinary])).toBe(run)
    const resolved = resolveChatTurnSteeringPresentation(run, [answer])
    expect(buildChatTurnLayoutPlan([run], 760).height - buildChatTurnLayoutPlan([resolved], 760).height).toBe(68)
    expect(JSON.stringify(run)).toBe(original)
  })
})
