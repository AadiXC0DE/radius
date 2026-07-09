import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  createAssistantMarkdownComponents,
  formatShellCommandCopyText,
  formatShellCommandSnippet,
  isShellCodeLanguage,
} from '../assistantMarkdownComponents'

describe('assistant markdown shell blocks', () => {
  it('recognizes shell language aliases', () => {
    expect(isShellCodeLanguage('bash')).toBe(true)
    expect(isShellCodeLanguage('shell')).toBe(true)
    expect(isShellCodeLanguage('zsh')).toBe(true)
    expect(isShellCodeLanguage('typescript')).toBe(false)
  })

  it('formats unprompted shell snippets with prompts', () => {
    expect(formatShellCommandSnippet('cd sol && pnpm build\ncd sol && pnpm test\n')).toBe(
      '$ cd sol && pnpm build\n$ cd sol && pnpm test',
    )
  })

  it('preserves snippets that already include prompts', () => {
    expect(formatShellCommandSnippet('$ pnpm test\noutput')).toBe('$ pnpm test\noutput')
  })

  it('copies shell snippets without prompt characters', () => {
    expect(formatShellCommandCopyText('cd sol && pnpm build\ncd sol && pnpm test\n')).toBe(
      'cd sol && pnpm build\ncd sol && pnpm test',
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
              {'cd sol && pnpm build\ncd sol && pnpm test\n'}
            </code>
          ),
        })}
      </>,
    )

    expect(rendered).toContain('Shell')
    expect(rendered).toContain('$ cd sol &amp;&amp; pnpm build')
    expect(rendered).toContain('$ cd sol &amp;&amp; pnpm test')
    expect(rendered).not.toContain('data-language')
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
        ? 'sol://files/?path=%2Frepo%2Fapp%2FDEVELOPMENT.md'
        : 'sol://files/?path=%2Frepo%2Fapp%2Fpackage.json&line=7',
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
    expect(rendered).toContain('href="sol://files/?path=%2Frepo%2Fapp%2Fpackage.json&amp;line=7"')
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
})
