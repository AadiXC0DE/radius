// @vitest-environment jsdom

import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'

import {
  createAssistantMarkdownComponents,
  formatShellCommandCopyText,
  formatShellCommandSnippet,
  isShellCodeLanguage,
} from '../assistantMarkdownComponents'

vi.mock('../../agent-items/FileTreeView', () => ({
  FileTreeView: ({ content }: { content: string }) => <pre>{content}</pre>,
  isFileTreeContent: () => false,
}))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true

describe('assistant markdown shell blocks', () => {
  it('preserves known image dimensions and uses 16:9 only as the unknown fallback', () => {
    const components = createAssistantMarkdownComponents()
    const Image = components.img
    expect(Image).toBeTypeOf('function')

    const known = renderToStaticMarkup(
      <>{Image?.({ src: 'known.png', alt: 'Known', width: 120, height: 240 })}</>,
    )
    expect(known).toContain('aspect-ratio:0.5')
    expect(known).toContain('width:min(100%, 120px)')
    expect(known).toContain('width="120"')
    expect(known).toContain('height="240"')

    const unknown = renderToStaticMarkup(
      <>{Image?.({ src: 'unknown.png', alt: 'Unknown' })}</>,
    )
    expect(unknown).toContain('aspect-ratio:1.7777777777777777')
    expect(unknown).toContain('width:100%')
  })

  it('recognizes shell language aliases', () => {
    expect(isShellCodeLanguage('bash')).toBe(true)
    expect(isShellCodeLanguage('shell')).toBe(true)
    expect(isShellCodeLanguage('zsh')).toBe(true)
    expect(isShellCodeLanguage('typescript')).toBe(false)
  })

  it('formats unprompted shell snippets with prompts', () => {
    expect(formatShellCommandSnippet('cd radius && pnpm build\ncd radius && pnpm test\n')).toBe(
      '$ cd radius && pnpm build\n$ cd radius && pnpm test',
    )
  })

  it('preserves snippets that already include prompts', () => {
    expect(formatShellCommandSnippet('$ pnpm test\noutput')).toBe('$ pnpm test\noutput')
  })

  it('copies shell snippets without prompt characters', () => {
    expect(formatShellCommandCopyText('cd radius && pnpm build\ncd radius && pnpm test\n')).toBe(
      'cd radius && pnpm build\ncd radius && pnpm test',
    )
    expect(formatShellCommandCopyText('$ pnpm test\n> node -v\noutput')).toBe(
      'pnpm test\nnode -v\noutput',
    )
  })

  it('renders bash fences as the Shell surface instead of a generic code block', () => {
    const components = createAssistantMarkdownComponents()
    const Pre = components.pre
    expect(Pre).toBeTypeOf('function')

    const rendered = renderToStaticMarkup(
      <>
        {Pre?.({
          children: (
            <code className="language-bash">
              {'cd radius && pnpm build\ncd radius && pnpm test\n'}
            </code>
          ),
        })}
      </>,
    )

    expect(rendered).toContain('Shell')
    expect(rendered).toContain('$ cd radius &amp;&amp; pnpm build')
    expect(rendered).toContain('$ cd radius &amp;&amp; pnpm test')
    expect(rendered).not.toContain('data-language')
  })

  it.each([
    {
      name: 'shell',
      language: 'bash',
      code: '$ pnpm test\n> node -v\n',
      buttonLabel: 'Copy shell commands',
      expectedCopy: 'pnpm test\nnode -v',
    },
    {
      name: 'generic',
      language: 'js',
      code: 'console.log("copied")\n',
      buttonLabel: 'Copy code',
      expectedCopy: 'console.log("copied")\n',
    },
  ])('copies $name fenced blocks through the Radius clipboard bridge', async ({
    language,
    code,
    buttonLabel,
    expectedCopy,
  }) => {
    const writeClipboardText = vi.fn().mockResolvedValue(true)
    const navigatorWriteText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window, 'browserShell', {
      configurable: true,
      value: { writeClipboardText },
    })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: navigatorWriteText },
    })

    const components = createAssistantMarkdownComponents()
    const Pre = components.pre
    const container = document.createElement('div')
    const root = createRoot(container)

    await act(async () => {
      root.render(
        <>
          {Pre?.({
            children: <code className={`language-${language}`}>{code}</code>,
          })}
        </>,
      )
    })

    const copyButton = container.querySelector<HTMLButtonElement>(
      `button[aria-label="${buttonLabel}"]`,
    )
    expect(copyButton).not.toBeNull()
    await act(async () => {
      copyButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    expect(writeClipboardText).toHaveBeenCalledOnce()
    expect(writeClipboardText).toHaveBeenCalledWith(expectedCopy)
    expect(navigatorWriteText).not.toHaveBeenCalled()

    await act(async () => root.unmount())
    Reflect.deleteProperty(window, 'browserShell')
    Reflect.deleteProperty(navigator, 'clipboard')
  })

  it('renders generic code fences with the shell-style block frame', () => {
    const components = createAssistantMarkdownComponents()
    const Pre = components.pre
    expect(Pre).toBeTypeOf('function')

    const rendered = renderToStaticMarkup(
      <>
        {Pre?.({
          children: (
            <code className="language-js">
              {'CreateTweet\nDeleteTweet\nFavoriteTweet\n'}
            </code>
          ),
        })}
      </>,
    )

    expect(rendered).toContain('rounded-[14px]')
    expect(rendered).toContain('js')
    expect(rendered).toContain('CreateTweet')
    expect(rendered).toContain('aria-label="Copy code"')
    expect(rendered).not.toContain('<header')
    expect(rendered).not.toContain('border-b')
  })

  it('renders local file links with a leading file icon and line label', () => {
    const components = createAssistantMarkdownComponents({
      normalizeHref: (href) => href.includes('DEVELOPMENT.md')
        ? 'radius://files/?path=%2Frepo%2Fapp%2FDEVELOPMENT.md'
        : 'radius://files/?path=%2Frepo%2Fapp%2Fpackage.json&line=7',
      fileLinkFromHref: (href) => href.includes('DEVELOPMENT.md')
        ? { filePath: '/repo/app/DEVELOPMENT.md' }
        : {
            filePath: '/repo/app/package.json',
            line: 7,
          },
    })
    const Anchor = components.a
    expect(Anchor).toBeTypeOf('function')

    const rendered = renderToStaticMarkup(
      <>
        {Anchor?.({
          href: 'file:///repo/app/package.json?line=7',
          children: 'package.json',
        })}
      </>,
    )

    expect(rendered).toContain('data-chat-file-link=""')
    expect(rendered).toContain('data-chat-file-link-icon=""')
    expect(rendered).toContain('href="radius://files/?path=%2Frepo%2Fapp%2Fpackage.json&amp;line=7"')
    expect(rendered).toContain('package.json (line 7)')
    expect(rendered).toContain('no-underline')
    expect(rendered).toContain('text-[#339CFF]')
    expect(rendered).toContain('decoration-[#339CFF]')
    expect(rendered).toContain('hover:decoration-dotted')
    expect(rendered).toContain('color:currentColor')
    expect(rendered).toContain('font-size:1.45em')
    expect(rendered).toContain('align-middle')

    const markdownRendered = renderToStaticMarkup(
      <>
        {Anchor?.({
          href: 'file:///repo/app/DEVELOPMENT.md',
          children: 'DEVELOPMENT.md',
        })}
      </>,
    )
    expect(markdownRendered).toContain('\uE04D')
    expect(markdownRendered).not.toContain('\uE060')
  })

  it('routes local file clicks through the host instead of native window.open', async () => {
    const openFileHref = vi.fn(() => true)
    const components = createAssistantMarkdownComponents({
      normalizeHref: () => 'radius://files/?path=%2Frepo%2Fsample.png',
      fileLinkFromHref: () => ({ filePath: '/repo/sample.png' }),
      openFileHref,
    })
    const Anchor = components.a
    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => {
      root.render(<>{Anchor?.({ href: '/repo/sample.png', children: 'sample.png' })}</>)
    })

    const link = container.querySelector('a')
    expect(link).not.toBeNull()
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    await act(async () => link?.dispatchEvent(click))

    expect(openFileHref).toHaveBeenCalledWith('radius://files/?path=%2Frepo%2Fsample.png')
    expect(click.defaultPrevented).toBe(true)
    await act(async () => root.unmount())
  })
})
