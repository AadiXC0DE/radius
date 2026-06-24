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
})
