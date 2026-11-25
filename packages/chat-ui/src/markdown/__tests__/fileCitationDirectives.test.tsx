// @vitest-environment jsdom

import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownMessage } from '../MarkdownMessage'
import { MemoizedMarkdownMessage } from '../MemoizedMarkdownMessage'
import { createAssistantMarkdownComponents } from '../assistantMarkdownComponents'

vi.mock('@inspector/ui', () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const path = '/Users/radius/outputs/report.xlsx'
const directive = `:codex-file-citation{path="${path}" artifact_kind="workbook" purpose="output"}`

describe('Codex file-citation directives', () => {
  describe.each(['regular', 'memoized'] as const)('%s original-source matching', renderer => {
    it.each([
      `Done &amp; saved. ${directive}`,
      `Done &amp;amp; saved. ${directive}`,
      `Done \\*saved\\*. ${directive}`,
      `${directive} done &amp; saved \\*now\\*.`,
      `Done &#38; &#x26; &copy; &#x1F600;. ${directive}`,
      `${directive} &amp; ${directive}`,
    ])('renders literal citations independently of surrounding escapes/entities: %s', async text => {
      const container = document.createElement('div')
      const root = createRoot(container)
      const components = createAssistantMarkdownComponents()
      try {
        await act(async () => root.render(renderer === 'memoized'
          ? <MemoizedMarkdownMessage text={text} id="source-match" components={components} />
          : <MarkdownMessage text={text} components={components} />))
        expect(container.querySelectorAll('a')).toHaveLength(text.split(directive).length - 1)
        expect(container.textContent).not.toContain(':codex-file-citation')
      } finally {
        await act(async () => root.unmount())
      }
    })

    it.each([
      `\\${directive} &amp; ${directive}`,
      `${directive.replace(':codex', '&#58;codex')} &amp; ${directive}`,
      `${directive} &amp; \\${directive}`,
      `${directive} &amp; ${directive.replace(':codex', '&colon;codex')}`,
      `\`${directive}\` &amp; ${directive}`,
    ])('does not confuse identical decoded lookalikes with literal citations: %s', async text => {
      const container = document.createElement('div')
      const root = createRoot(container)
      const components = createAssistantMarkdownComponents()
      try {
        await act(async () => root.render(renderer === 'memoized'
          ? <MemoizedMarkdownMessage text={text} id="source-lookalike" components={components} />
          : <MarkdownMessage text={text} components={components} />))
        expect(container.querySelectorAll('a')).toHaveLength(1)
        expect(container.textContent).toContain(':codex-file-citation')
      } finally {
        await act(async () => root.unmount())
      }
    })
  })

  it.each(['regular', 'memoized'] as const)('renders the reported single-colon directive and routes clicks through the host (%s)', async renderer => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const destination = `radius://files/?path=${encodeURIComponent(path)}`
    const openFileHref = vi.fn(() => true)
    const components = createAssistantMarkdownComponents({
      normalizeHref: href => href === path ? destination : href,
      fileLinkFromHref: href => href === path ? { filePath: path } : null,
      openFileHref,
    })
    const text = `Here is the synthetic report.\n\n${directive}`
    try {
      await act(async () => root.render(renderer === 'memoized'
        ? <MemoizedMarkdownMessage text={text} id="citation-regression" components={components} />
        : <MarkdownMessage text={text} components={components} />))
      const link = container.querySelector<HTMLAnchorElement>('[data-chat-file-link]')
      expect(link).not.toBeNull()
      expect(link?.textContent).toContain('report.xlsx')
      expect(link?.getAttribute('href')).toBe(destination)
      expect(container.textContent).not.toContain(':codex-file-citation')
      expect(container.textContent).not.toContain('artifact_kind')
      await act(async () => link?.click())
      expect(openFileHref).toHaveBeenCalledExactlyOnceWith(destination)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it.each([
    `\`${directive}\``,
    `\`\`\`text\n${directive}\n\`\`\``,
    ':codex-file-citation{path="javascript:alert(1)"}',
    ':codex-file-citation{path="https://example.test/report.xlsx"}',
    ':codex-file-citation{artifact_kind="workbook"}',
    ':codex-file-citation{path="/Users/radius/outputs/report.xlsx"',
    `\\${directive}`,
    directive.replace(':codex', '&#58;codex'),
    `:${directive}`,
    ':codex-file-citation{path="//example.test/report.xlsx"}',
    ':codex-file-citation{path="/tmp/../secret.xlsx"}',
    ':codex-file-citation{path="/tmp/report.xlsx" path="/tmp/other.xlsx"}',
    ':codex-file-citation{path="/tmp/report\\u0000.xlsx"}',
    ':codex-file-citation{path="/tmp/report\\u202e.xlsx"}',
    ':codex-file-citation{path="/tmp/report.xlsx" onClick=alert(1)}',
    ':codex-file-citation{path="/tmp/report.xlsx"purpose="output"}',
    ':codex-file-citation{path="/tmp/report.xlsx" purpose="output}',
    ':codex-file-citation{path="relative/report.xlsx"}',
    ':codex-file-citation{path="data:text/html,hello"}',
    ':codex-file-citation{path="/tmp/report\\ud800.xlsx"}',
  ])('does not activate literal, unsafe, or incomplete directives: %s', async text => {
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(async () => root.render(<MemoizedMarkdownMessage text={text} id="citation-literal" components={createAssistantMarkdownComponents()} />))
      // GFM independently autolinks a literal https URL. The directive must
      // remain literal, not become a local-file citation or executable URL.
      if (text.includes('https://example.test/')) {
        expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.test/report.xlsx%22%7D')
      } else {
        expect(container.querySelector('a')).toBeNull()
      }
      expect(container.querySelector('[data-chat-file-link]')).toBeNull()
      expect(container.textContent).toContain(':codex-file-citation')
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('encodes filename delimiters without interpreting them as a query or a line number', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const special = '/tmp/report #1?50%:123.xlsx'
    try {
      await act(async () => root.render(<MemoizedMarkdownMessage text={`:codex-file-citation{path="${special}"}`} id="special-path" components={createAssistantMarkdownComponents()} />))
      expect(container.querySelector('a')?.getAttribute('href')).toBe('/tmp/report%20%231%3F50%25%3A123.xlsx')
      expect(container.textContent).toBe('report #1?50%:123.xlsx')
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('renders completed citations while a message is streaming and after reload-style remount', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      for (const isStreaming of [true, false]) {
        await act(async () => root.render(<MemoizedMarkdownMessage text={`Before ${directive} after ${directive}`} id={`stream-${isStreaming}`} isStreaming={isStreaming} components={createAssistantMarkdownComponents()} />))
        expect(container.querySelectorAll('a')).toHaveLength(2)
        expect(container.textContent).toBe('Before report.xlsx after report.xlsx')
      }
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('keeps streaming partial directives inert until the closing brace arrives', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const components = createAssistantMarkdownComponents()
    try {
      for (const length of [8, 20, directive.length - 1]) {
        await act(async () => root.render(<MemoizedMarkdownMessage text={directive.slice(0, length)} id="partial" isStreaming components={components} />))
        expect(container.querySelector('a')).toBeNull()
      }
      await act(async () => root.render(<MemoizedMarkdownMessage text={directive} id="partial" isStreaming components={components} />))
      expect(container.querySelector('a')?.textContent).toBe('report.xlsx')
    } finally {
      await act(async () => root.unmount())
    }
  })
})
