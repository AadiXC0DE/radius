import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { buildSkillMentionContent } from '../../src/renderer/features/chat/input/browser-shell-skill-command.ts'
import { extractMentionContextsFromJSON } from '../../src/renderer/features/chat/input/browser-shell-mention-context.ts'

function readSolSource(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8')
}

function cssRule(source: string, selector: string): string {
  const start = source.indexOf(selector)
  assert.notEqual(start, -1)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  assert.notEqual(open, -1)
  assert.notEqual(close, -1)
  return source.slice(open + 1, close)
}

test('browser-shell skill slash command inserts a real mention node payload', () => {
  assert.deepEqual(buildSkillMentionContent({ id: 'visual-debug' }), {
    type: 'mention',
    attrs: {
      id: 'visual-debug',
      label: 'visual-debug',
      mentionSuggestionChar: '/',
      path: 'skill',
      commandId: 'visual-debug',
    },
  })
})

test('browser-shell mention extraction includes skill mention nodes', () => {
  const contexts = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'mention',
            attrs: {
              id: 'svg-animations',
              label: '/svg-animations',
              path: 'skill',
              commandId: 'svg-animations',
            },
          },
        ],
      },
    ],
  })

  assert.equal(contexts.length, 1)
  assert.equal(contexts[0]?.id, 'svg-animations')
  assert.equal(contexts[0]?.label, '/svg-animations')
  assert.equal(contexts[0]?.path, 'skill')
  assert.equal(contexts[0]?.commandId, 'svg-animations')
  assert.equal(contexts[0]?.kind, 'skill')
  assert.equal(contexts[0]?.startLine, undefined)
  assert.equal(contexts[0]?.endLine, undefined)
})

test('browser-shell mention extraction keeps legacy slashCommand compatibility', () => {
  const contexts = extractMentionContextsFromJSON({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'slashCommand',
            attrs: {
              id: 'legacy-skill',
              label: 'legacy-skill',
              path: 'skill',
              commandId: 'legacy-skill',
            },
          },
        ],
      },
    ],
  })

  assert.equal(contexts.length, 1)
  assert.equal(contexts[0]?.path, 'skill')
  assert.equal(contexts[0]?.commandId, 'legacy-skill')
})

test('browser-shell skill mentions use the same blue token as file links', () => {
  const mentionNodeSource = readSolSource(
    'src/renderer/features/chat/input/browser-shell-mention-node.tsx',
  )
  const stylesSource = readSolSource('src/renderer/shared/styles/browser-shell.css')

  assert.match(
    mentionNodeSource,
    /browser-shell-skill-mention text-\[var\(--chat-browser-link\)\]/,
  )
  assert.match(
    mentionNodeSource,
    /browser-shell-file-mention text-\[var\(--chat-browser-link\)\]/,
  )

  const skillMentionRule = cssRule(
    stylesSource,
    '.ProseMirror .mention.browser-shell-skill-mention {',
  )
  const skillMentionButtonRule = cssRule(
    stylesSource,
    '.ProseMirror .mention.browser-shell-skill-mention button {',
  )
  const skillMentionIconRule = cssRule(
    stylesSource,
    '.ProseMirror .mention.browser-shell-skill-mention svg {',
  )

  assert.match(skillMentionRule, /color: var\(--chat-browser-link\);/)
  assert.match(skillMentionButtonRule, /color: inherit;/)
  assert.match(skillMentionIconRule, /color: inherit;/)
  assert.doesNotMatch(skillMentionRule, /#007aff|#4da2ff/)
  assert.doesNotMatch(skillMentionButtonRule, /#007aff|#4da2ff/)
  assert.doesNotMatch(skillMentionIconRule, /#007aff|#4da2ff/)
})

test('browser-shell skill menu preserves the last hovered selection after mouse leave', () => {
  const suggestionMenuSource = readSolSource(
    'src/renderer/features/chat/input/browser-shell-suggestion-menu.tsx',
  )

  assert.match(suggestionMenuSource, /onMouseEnter=\{\(\) => setSelectedIndex\(index\)\}/)
  assert.doesNotMatch(suggestionMenuSource, /onMouseLeave=\{\(\) => setSelectedIndex\(0\)\}/)
})

test('browser-shell suggestion menu captures Tab before browser focus traversal', () => {
  const suggestionMenuSource = readSolSource(
    'src/renderer/features/chat/input/browser-shell-suggestion-menu.tsx',
  )

  assert.match(suggestionMenuSource, /const handleMenuKeyDown = React\.useCallback/)
  assert.match(suggestionMenuSource, /event\.key === 'Enter' \|\| event\.key === 'Tab'/)
  assert.match(suggestionMenuSource, /document\.addEventListener\('keydown', handleDocumentKeyDown, true\)/)
  assert.match(suggestionMenuSource, /document\.removeEventListener\('keydown', handleDocumentKeyDown, true\)/)
  assert.match(suggestionMenuSource, /onKeyDown: \(\{ event \}: \{ event: KeyboardEvent \}\) => handleMenuKeyDown\(event\)/)
})
