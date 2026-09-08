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
  assert.match(
    source,
    /group\/collapsed-tool-activity[^']*text-neutral-500[^']*dark:text-neutral-500/,
    'tool activity should be darker in light mode without changing its dark-mode color',
  )
  assert.doesNotMatch(source, /if \(hasTools\) return isActive \? 'Exploring' : 'Explored'/)
  assert.doesNotMatch(source, /text-\[color-mix\(in_srgb,var\(--browser-chrome-icon-hover\)_47%,transparent\)\]/)
})

test('interleaved activity icons and labels share the parent hover transition', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8')

  assert.match(
    source,
    /group\/collapsed-tool-activity[\s\S]{0,300}transition-colors[\s\S]{0,300}hover:text-neutral-700/,
    'the activity row should own the hover color transition for both its icon and label',
  )
  assert.doesNotMatch(
    source,
    /interleaved-header[\s\S]{0,400}group-hover\/collapsed-tool-activity:text-neutral-700/,
    'the label must not bypass the parent transition with its own immediate hover color',
  )
})

test('worked activity, inline code, and links use the selected palette without changing block surfaces', async () => {
  const transcript = await readFile(join(chatUiRoot, 'shells/ChatScrollableTranscript.tsx'), 'utf8')
  const markdown = await readFile(join(chatUiRoot, 'markdown/MarkdownMessage.tsx'), 'utf8')
  const markdownHelpers = await readFile(join(chatUiRoot, 'helpers/markdownHelpers.tsx'), 'utf8')
  const assistantMarkdown = await readFile(join(chatUiRoot, 'markdown/assistantMarkdownComponents.tsx'), 'utf8')

  assert.match(
    transcript,
    /worked-disclosure-button[\s\S]*?text-neutral-500[\s\S]*?dark:text-neutral-500/,
    'Worked should use neutral-500 in light and retain neutral-500 in dark mode',
  )
  for (const source of [markdown, markdownHelpers]) {
    assert.match(source, /bg-neutral-100 dark:bg-neutral-800\/60/)
    assert.match(source, /bg-neutral-200 dark:bg-neutral-800\/60[^']*block/)
  }
  assert.match(assistantMarkdown, /isInline[\s\S]*?bg-neutral-100[^']*dark:bg-neutral-800\/60/)
  assert.match(assistantMarkdown, /: 'block[^']*bg-neutral-200[^']*dark:bg-neutral-800\/60'/)
  for (const source of [markdown, assistantMarkdown]) {
    assert.match(source, /text-\(--chat-browser-link\) underline hover:opacity-85/)
    assert.doesNotMatch(source, /text-blue-600[^"']*underline/)
  }
})

test('interleaved groups with no title and no details render nothing (no bare icon flash)', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8')
  assert.match(
    source,
    /if \(hasTools && !titlePrefix\.trim\(\) && !hasDetailRows\) \{\n\s*return isActive && hasNonEmptyThinking \? thinkingShimmer : null\n\s*\}/,
    'empty unclassified groups render the Thinking shimmer while reasoning is live, otherwise nothing — never a bare activity icon',
  )
})
