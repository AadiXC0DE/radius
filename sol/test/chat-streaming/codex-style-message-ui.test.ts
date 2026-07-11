import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const chatUiRoot = join(import.meta.dirname, '../../../packages/chat-ui/src')

test('active thinking rows render inline as a generic shimmer without Thought dropdowns', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedThinkingView.tsx'), 'utf8')

  assert.match(
    source,
    /data-streaming-style-part="thinking-inline"/,
    'thinking should render inline with the work stream',
  )
  assert.match(
    source,
    /data-streaming-style-part="thinking-shimmer"/,
    'reasoning should render as a generic active shimmer without exposing hidden text',
  )
  assert.doesNotMatch(source, /data-streaming-style-part="thinking-markdown-wrapper"/)
  assert.doesNotMatch(source, /data-streaming-style-part="thinking-details"/)
  assert.doesNotMatch(source, /<details/)
  assert.doesNotMatch(source, /<summary/)
})

test('interleaved exploration keeps the compact Codex-style activity rows', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8')

  assert.match(source, /const latestDetail = workModel\.details\[workModel\.details\.length - 1\]/)
  assert.match(source, /return detailTitle\(latestDetail, isDetailActive\(latestDetail, isActive, true\)\)/)
  assert.match(source, /activityIconForDetail\(latestDetail\)/)
  assert.match(source, /data-streaming-style-part="interleaved-button"/)
  assert.match(source, /data-streaming-style-part="interleaved-title"/)
  assert.match(source, /text-neutral-400/)
  assert.doesNotMatch(source, /if \(hasTools\) return isActive \? 'Exploring' : 'Explored'/)
  assert.doesNotMatch(source, /text-\[color-mix\(in_srgb,var\(--browser-chrome-icon-hover\)_47%,transparent\)\]/)
})

test('interleaved groups with no title and no details render nothing (no bare icon flash)', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8')
  assert.match(
    source,
    /if \(hasTools && !titlePrefix\.trim\(\) && !hasDetailRows\) \{\n\s*return isActive && hasNonEmptyThinking \? thinkingShimmer : null\n\s*\}/,
    'empty unclassified groups render the Thinking shimmer while reasoning is live, otherwise nothing — never a bare activity icon',
  )
})
