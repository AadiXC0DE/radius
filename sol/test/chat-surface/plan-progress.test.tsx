import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentRunEntry, ToolItem } from '@inspector/chat-core'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  derivePlanProgressState,
  planProgressFromToolItem,
} from '../../src/renderer/features/chat/plan-progress/plan-progress-model.ts'
import {
  PlanProgressActivity,
  PlanProgressPill,
} from '../../src/renderer/features/chat/plan-progress/plan-progress-pill.tsx'

function planTool(overrides: Partial<ToolItem> = {}): ToolItem {
  return {
    kind: 'tool',
    key: 'plan-tool',
    runId: 'run-1',
    callId: 'plan-call',
    label: 'Plan',
    toolName: 'CodexPlan',
    tool: {
      kind: 'todos',
      protocol: 'codex_wrapper',
      isExploreLike: false,
    },
    status: 'completed',
    payload: {
      result: {
        success: {
          todos: [
            { id: 'one', content: 'Inspect the current flow', status: 'completed' },
            { id: 'two', content: 'Build the plan pill', status: 'in_progress' },
            { id: 'three', content: 'Verify both surfaces', status: 'pending' },
          ],
          totalCount: 3,
        },
      },
    },
    ...overrides,
  }
}

test('derives Codex plan progress and removes plan updates from transcript runs', () => {
  const item = planTool()
  const run: AgentRunEntry = {
    key: 'run-entry',
    turnIndex: 2,
    runId: 'run-1',
    items: [
      item,
      {
        kind: 'assistant',
        key: 'assistant',
        runId: 'run-1',
        segmentId: 'segment',
        text: 'Working on it.',
        isFinal: false,
      },
    ],
  }

  const state = derivePlanProgressState([run], 2)

  assert.deepEqual(state.activePlan, {
    key: 'plan-tool',
    steps: [
      { id: 'one', content: 'Inspect the current flow', status: 'completed' },
      { id: 'two', content: 'Build the plan pill', status: 'in_progress' },
      { id: 'three', content: 'Verify both surfaces', status: 'pending' },
    ],
    totalCount: 3,
    completedCount: 1,
    currentStepIndex: 1,
  })
  assert.deepEqual(state.transcriptAgentRuns[0].items.map((entry) => entry.key), ['assistant'])
})

test('reads Claude TodoWrite plans from tool arguments', () => {
  const item = planTool({
    key: 'claude-plan',
    toolName: 'TodoWrite',
    tool: {
      kind: 'todos',
      protocol: 'native',
      isExploreLike: false,
    },
    payload: {
      args: {
        todos: [
          { content: 'Trace the event', status: 'TODO_STATUS_COMPLETED' },
          { content: 'Update the composer', status: 'TODO_STATUS_IN_PROGRESS' },
        ],
      },
    },
  })

  assert.deepEqual(planProgressFromToolItem(item), {
    key: 'claude-plan',
    steps: [
      { id: 'claude-plan-step-0', content: 'Trace the event', status: 'completed' },
      { id: 'claude-plan-step-1', content: 'Update the composer', status: 'in_progress' },
    ],
    totalCount: 2,
    completedCount: 1,
    currentStepIndex: 1,
  })
})

test('skips cancelled steps when selecting the next current step', () => {
  const plan = planProgressFromToolItem(planTool({
    payload: {
      result: {
        success: {
          todos: [
            { id: 'one', content: 'Complete setup', status: 'completed' },
            { id: 'two', content: 'Skip obsolete work', status: 'cancelled' },
            { id: 'three', content: 'Verify the result', status: 'pending' },
          ],
        },
      },
    },
  }))

  assert.equal(plan?.currentStepIndex, 2)
})

test('does not revive a stale plan from an older turn', () => {
  const state = derivePlanProgressState([
    {
      key: 'old-run',
      turnIndex: 1,
      runId: 'old',
      items: [planTool({ key: 'old-plan', runId: 'old' })],
    },
    {
      key: 'active-run',
      turnIndex: 2,
      runId: 'active',
      items: [],
    },
  ], 2)

  assert.equal(state.activePlan, null)
  assert.equal(state.transcriptAgentRuns[0].items.length, 0)
})

test('does not revive the previous turn plan while a follow-up is starting', () => {
  const state = derivePlanProgressState([
    {
      key: 'previous-run',
      turnIndex: 1,
      turnId: 'previous-turn',
      runId: 'previous',
      items: [planTool({ key: 'previous-plan', runId: 'previous' })],
    },
  ], 2, 'follow-up-turn')

  assert.equal(state.activePlan, null)
  assert.equal(state.transcriptAgentRuns[0].items.length, 0)
})

test('requires the active turn id when a replacement uses the same turn index', () => {
  const state = derivePlanProgressState([
    {
      key: 'superseded-run',
      turnIndex: 2,
      turnId: 'superseded-turn',
      runId: 'superseded',
      items: [planTool({ key: 'superseded-plan', runId: 'superseded' })],
    },
  ], 2, 'replacement-turn')

  assert.equal(state.activePlan, null)
})

test('renders the compact progress pill and complete hover list', () => {
  const plan = planProgressFromToolItem(planTool())
  assert.ok(plan)

  const html = renderToStaticMarkup(<PlanProgressPill plan={plan} />)

  assert.match(html, /data-chat-plan-progress="true"/)
  assert.match(html, /Step 2 \/ 3/)
  assert.match(html, /Plan progress: step 2 of 3/)
  assert.match(html, /role="tooltip"/)
  assert.match(html, /animate-spin/)
  assert.match(html, /max-w-80/)
  assert.match(html, /absolute inset-x-0 bottom-1 flex min-h-7/)
  assert.match(html, /bg-gradient-to-t/)
  assert.match(html, /group-hover\/plan-progress:visible/)
  assert.doesNotMatch(html, /group-focus-within/)
  assert.doesNotMatch(html, /shadow-/)
  assert.doesNotMatch(html, />1\.<\/span>/)
  assert.match(html, /Inspect the current flow/)
  assert.match(html, /Build the plan pill/)
  assert.match(html, /Verify both surfaces/)
})

test('composes existing activity with plan progress', () => {
  const plan = planProgressFromToolItem(planTool())
  assert.ok(plan)

  const html = renderToStaticMarkup(
    <PlanProgressActivity plan={plan}>
      <div>Background task</div>
    </PlanProgressActivity>,
  )

  assert.match(html, /Background task/)
  assert.match(html, /data-chat-plan-progress="true"/)
  assert.equal(renderToStaticMarkup(<PlanProgressActivity plan={null} />), '')
})
