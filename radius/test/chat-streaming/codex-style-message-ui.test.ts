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
  assert.match(source, /text-\(--browser-chrome-icon\)/)
  assert.doesNotMatch(source, /if \(hasTools\) return isActive \? 'Exploring' : 'Explored'/)
  assert.doesNotMatch(source, /text-\[color-mix\(in_srgb,var\(--browser-chrome-icon-hover\)_47%,transparent\)\]/)
})

test('worked and tool activity hover states use semantic chat foregrounds', async () => {
  const [transcript, interleaved] = await Promise.all([
    readFile(join(chatUiRoot, 'shells/ChatScrollableTranscript.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8'),
  ])
  const workedDisclosure = transcript.slice(
    transcript.indexOf('const WorkedActivityDisclosure'),
    transcript.indexOf('interface AgentItemContentShellProps'),
  )
  const interleavedSummary = interleaved.slice(
    interleaved.indexOf('const summaryClassName'),
    interleaved.indexOf('const fileChangeTitleIsRunning'),
  )

  for (const source of [workedDisclosure, interleavedSummary]) {
    assert.match(source, /text-\(--browser-chrome-icon\)/)
    assert.match(source, /hover:text-\(--chat-message-text\)/)
    assert.doesNotMatch(source, /hover:text-neutral-/)
    assert.doesNotMatch(source, /dark:hover:/)
  }
})

test('Radius dark utilities follow the resolved window theme instead of the OS media query', async () => {
  const [styles, internalTheme, appearanceHook] = await Promise.all([
    readFile(
      join(import.meta.dirname, '../../src/renderer/shared/styles/browser-shell.css'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../src/renderer/lib/internal-pages/theme.ts'),
      'utf8',
    ),
    readFile(
      join(import.meta.dirname, '../../src/renderer/shared/hooks/use-appearance.ts'),
      'utf8',
    ),
  ])

  assert.match(styles, /@custom-variant dark \(&:is\(\.dark, \.dark \*\)\);/)
  assert.match(internalTheme, /classList\.toggle\('dark', theme === 'dark'\)/)
  assert.match(appearanceHook, /classList\.toggle\('dark', snapshot\.resolvedTheme === 'dark'\)/)
})

test('interleaved groups with no title and no details render nothing (no bare icon flash)', async () => {
  const source = await readFile(join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'), 'utf8')
  assert.match(
    source,
    /if \(hasTools && !titlePrefix\.trim\(\) && !hasDetailRows\) \{\n\s*return isActive && hasNonEmptyThinking \? thinkingShimmer : null\n\s*\}/,
    'empty unclassified groups render the Thinking shimmer while reasoning is live, otherwise nothing — never a bare activity icon',
  )
})

test('assistant transcript text uses the semantic foreground in every render path', async () => {
  const [sharedAssistant, memoizedMarkdown, markdown, citationAwareAssistant] = await Promise.all([
    readFile(join(chatUiRoot, 'agent-items/SharedAssistantTextView.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'markdown/MemoizedMarkdownMessage.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'markdown/MarkdownMessage.tsx'), 'utf8'),
    readFile(
      join(
        import.meta.dirname,
        '../../src/renderer/features/chat/components/citation-aware-assistant-text.tsx',
      ),
      'utf8',
    ),
  ])

  for (const source of [sharedAssistant, memoizedMarkdown, markdown, citationAwareAssistant]) {
    assert.match(source, /text-\(--chat-message-text\)/)
    assert.doesNotMatch(source, /text-neutral-900 dark:text-neutral-100/)
  }
})

test('expanded shell subevents use semantic surfaces and foregrounds', async () => {
  const source = await readFile(
    join(chatUiRoot, 'agent-items/SharedInterleavedExploreView.tsx'),
    'utf8',
  )
  const panel = source.slice(source.indexOf('function CommandShellPanel'))

  assert.match(panel, /bg-\(--chat-surface-elevated\)/)
  assert.match(panel, /text-\(--chat-message-text\)/)
  assert.match(panel, /text-\(--browser-chrome-icon\)/)
  assert.doesNotMatch(panel, /bg-neutral-100/)
  assert.doesNotMatch(panel, /dark:bg-neutral-800\/80/)
})

test('assistant inline and block code use the semantic muted surface', async () => {
  const [assistantComponents, markdown, compactHelpers] = await Promise.all([
    readFile(join(chatUiRoot, 'markdown/assistantMarkdownComponents.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'markdown/MarkdownMessage.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'helpers/markdownHelpers.tsx'), 'utf8'),
  ])

  for (const source of [assistantComponents, markdown, compactHelpers]) {
    assert.match(source, /bg-\(--chat-surface-muted\)/)
    assert.doesNotMatch(source, /bg-neutral-200/)
  }

  const richBlocks = assistantComponents.slice(
    assistantComponents.indexOf('function SharedCodeBlock'),
    assistantComponents.indexOf('function textFromReactNode'),
  )
  assert.match(richBlocks, /bg-\(--chat-surface-elevated\)/)
  assert.match(richBlocks, /text-\(--chat-message-text\)/)
  assert.doesNotMatch(richBlocks, /bg-neutral-100/)
  assert.doesNotMatch(richBlocks, /dark:bg-neutral-800\/80/)

  const tableComponents = assistantComponents.slice(assistantComponents.indexOf('table(props'))
  assert.match(tableComponents, /border-\(--chat-surface-border\)/)
  assert.match(tableComponents, /bg-\(--chat-surface-muted\)/)
  assert.doesNotMatch(tableComponents, /bg-neutral-100/)
})

test('file change summaries use semantic surfaces in private transcripts', async () => {
  const source = await readFile(join(chatUiRoot, 'shells/ChatScrollableTranscript.tsx'), 'utf8')
  const card = source.slice(
    source.indexOf('const FileChangesSummaryCard'),
    source.indexOf('const TranscriptModelChangeEvent'),
  )

  assert.match(card, /bg-\(--chat-surface-elevated\)/)
  assert.match(card, /bg-\(--chat-surface-muted\)/)
  assert.match(card, /border-\(--chat-surface-border\)/)
  assert.match(card, /text-\(--chat-message-text\)/)
  assert.doesNotMatch(card, /bg-white/)
})

test('expanded errors and search results use semantic private surfaces', async () => {
  const [agentRenderer, webSearch] = await Promise.all([
    readFile(join(chatUiRoot, 'agent-items/SharedAgentItemRenderer.tsx'), 'utf8'),
    readFile(join(chatUiRoot, 'tools/WebSearch/Presentation.tsx'), 'utf8'),
  ])
  const errorPayload = agentRenderer.slice(
    agentRenderer.indexOf('function SharedErrorNoticeView'),
    agentRenderer.indexOf('function formatErrorEventPayload'),
  )

  for (const source of [errorPayload, webSearch]) {
    assert.match(source, /bg-\(--chat-surface-elevated\)/)
    assert.match(source, /bg-\(--chat-surface-muted\)/)
    assert.match(source, /text-\(--chat-message-text\)/)
    assert.doesNotMatch(source, /bg-white/)
    assert.doesNotMatch(source, /bg-neutral-100/)
  }
})
