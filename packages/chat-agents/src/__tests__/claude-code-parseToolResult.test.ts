import { describe, it, expect } from 'vitest'
import { claudeCodeAdapter } from '../claude-code'

/**
 * Tests for parseToolResult behavior exercised via the adapter's normalizeEvent.
 *
 * parseToolResult is a private function called during normalizeToolResult.
 * We drive it through the public API: first send a tool_use (assistant) event
 * so the adapter registers the tool info, then send a tool_result (user) event
 * to trigger parseToolResult and inspect the resulting payload.
 */
describe('ClaudeCodeAdapter — parseToolResult via normalizeEvent', () => {
  it('EnterPlanMode: result includes success message', () => {
    // Clear state from prior tests
    claudeCodeAdapter.clearToolTracking()

    // Step 1: Register the tool via an assistant tool_use event
    claudeCodeAdapter.normalizeEvent({
      type: 'assistant',
      session_id: 'sess-plan',
      uuid: 'uuid-enter-1',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'toolu_enter_1', name: 'EnterPlanMode', input: {} },
        ],
      },
    })

    // Step 2: Send the tool_result via a user event
    const result = claudeCodeAdapter.normalizeEvent({
      type: 'user',
      session_id: 'sess-plan',
      uuid: 'uuid-enter-2',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_enter_1',
            content: 'Plan mode activated',
          },
        ],
      },
    })

    expect(result).not.toBeNull()
    expect(result!.type).toBe('tool_call')

    const toolResult = result as { type: 'tool_call'; result?: Record<string, unknown> }
    expect(toolResult.result).toBeDefined()
    expect(toolResult.result!.success).toMatchObject({
      message: 'Plan mode activated',
    })
  })

  it('EnterPlanMode: default message when result content is empty', () => {
    claudeCodeAdapter.clearToolTracking()

    claudeCodeAdapter.normalizeEvent({
      type: 'assistant',
      session_id: 'sess-plan',
      uuid: 'uuid-enter-d1',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'toolu_enter_d', name: 'EnterPlanMode', input: {} },
        ],
      },
    })

    const result = claudeCodeAdapter.normalizeEvent({
      type: 'user',
      session_id: 'sess-plan',
      uuid: 'uuid-enter-d2',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_enter_d', content: '' },
        ],
      },
    })

    expect(result).not.toBeNull()
    const toolResult = result as { type: 'tool_call'; result?: Record<string, unknown> }
    expect((toolResult.result!.success as Record<string, unknown>).message).toBe('Entered plan mode')
  })

  it('ExitPlanMode: result preserves plan from args', () => {
    claudeCodeAdapter.clearToolTracking()

    // Register tool_use with a plan argument
    claudeCodeAdapter.normalizeEvent({
      type: 'assistant',
      session_id: 'sess-plan',
      uuid: 'uuid-exit-1',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_exit_1',
            name: 'ExitPlanMode',
            input: { plan: 'Refactor the auth module' },
          },
        ],
      },
    })

    const result = claudeCodeAdapter.normalizeEvent({
      type: 'user',
      session_id: 'sess-plan',
      uuid: 'uuid-exit-2',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_exit_1',
            content: 'Exiting plan mode',
          },
        ],
      },
    })

    expect(result).not.toBeNull()
    const toolResult = result as { type: 'tool_call'; result?: Record<string, unknown> }
    const success = toolResult.result!.success as Record<string, unknown>
    expect(success.message).toBe('Exiting plan mode')
    expect(success.plan).toBe('Refactor the auth module')
  })
})
