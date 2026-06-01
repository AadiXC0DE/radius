import { describe, expect, it } from 'vitest'

import { setUserMessageEditingState } from '../chatEditingStateCache'
import type { UserMessageEditingState } from '../../contexts/UserMessageEditingStateContext'

function fileLike(name: string): File {
  return {
    name,
    size: 12,
    type: 'text/plain',
    lastModified: 123,
  } as File
}

function editingState(overrides: Partial<UserMessageEditingState> = {}): UserMessageEditingState {
  return {
    draftText: 'claim all tabs',
    draftHTML: '<p>claim all tabs</p>',
    model: 'gpt-5.5-codex',
    provider: 'openai',
    existingAttachments: [
      {
        id: 'attachment-1',
        originalName: 'notes.txt',
        absolutePath: '/tmp/notes.txt',
      },
    ],
    removedExistingAttachmentIds: new Set(['removed-1']),
    newAttachments: [fileLike('new.txt')],
    ...overrides,
  }
}

describe('ChatScrollableTranscript editing state cache', () => {
  it('does not report a mutation when clearing an absent message state', () => {
    const states = new Map<string, UserMessageEditingState>()

    expect(setUserMessageEditingState(states, 'message-1', null)).toBe(false)
    expect(states.size).toBe(0)
  })

  it('treats logically equal editing states as no-ops', () => {
    const states = new Map<string, UserMessageEditingState>()
    const first = editingState()

    expect(setUserMessageEditingState(states, 'message-1', first)).toBe(true)

    expect(
      setUserMessageEditingState(
        states,
        'message-1',
        editingState({
          existingAttachments: [...first.existingAttachments],
          removedExistingAttachmentIds: new Set(first.removedExistingAttachmentIds),
          newAttachments: [fileLike('new.txt')],
        }),
      ),
    ).toBe(false)
    expect(states.get('message-1')).toBe(first)

    expect(
      setUserMessageEditingState(
        states,
        'message-1',
        editingState({ draftText: 'changed' }),
      ),
    ).toBe(true)
    expect(states.get('message-1')?.draftText).toBe('changed')
  })

  it('reports a mutation only for the first delete of a present message state', () => {
    const states = new Map<string, UserMessageEditingState>([['message-1', editingState()]])

    expect(setUserMessageEditingState(states, 'message-1', null)).toBe(true)
    expect(setUserMessageEditingState(states, 'message-1', null)).toBe(false)
    expect(states.has('message-1')).toBe(false)
  })
})
