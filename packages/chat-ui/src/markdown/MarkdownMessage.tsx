import * as React from 'react'
import type { Components } from 'react-markdown'
import { Streamdown } from 'streamdown'
import remarkGfm from 'remark-gfm'

import { cn } from '@inspector/ui'
import { rehypeStreamingTokens } from './rehypeStreamingTokens'

const STREAMING_REHYPE_PLUGINS: Array<unknown> = [
  [rehypeStreamingTokens, { enabled: true }],
]
const SETTLED_REHYPE_PLUGINS: Array<unknown> = []

export type MarkdownMessageVariant = 'assistant' | 'thinking' | 'compact'

export function normalizeCodeFences(text: string): string {
  if (!text) return text

  let normalized = text.replace(/```\n(\d+:\d+:[^\n`]+)\n/g, (_match, ref) => {
    return '```' + encodeCodeReferenceSpaces(ref) + '\n'
  })

  normalized = normalized.replace(/```(\d+:\d+:[^\n`]+)/g, (_match, ref) => {
    return '```' + encodeCodeReferenceSpaces(ref)
  })

  normalized = normalized.replace(/([^\n])(```(?:\d+:\d+:[^\n`]+|[a-zA-Z]*))/g, '$1\n$2')
  normalized = normalized.replace(/(\n```)([A-Z])/g, '$1\n$2')
  normalized = normalized.replace(/(```\n?)([A-Z][a-zA-Z]*\s)/g, (_match, fence, capturedText) => {
    if (fence.endsWith('\n')) {
      return fence + '\n' + capturedText
    }
    return fence + '\n' + capturedText
  })
  normalized = normalized.replace(/(```)\n([-*#]|\d+\.)/g, '$1\n\n$2')

  return normalized
}

function encodeCodeReferenceSpaces(infoString: string): string {
  const match = infoString.match(/^(\d+:\d+:)(.+)$/)
  if (!match) return infoString
  return match[1] + match[2].replace(/ /g, '%20')
}

type MarkdownMessageProps = {
  text: string
  variant?: MarkdownMessageVariant
  className?: string
  components?: Partial<Components>
  isStreaming?: boolean
}

function createDefaultComponents(variant: MarkdownMessageVariant): Components {
  const paragraphClass =
    variant === 'thinking'
      ? 'my-1'
      : variant === 'compact'
        ? '[&:not(:first-child)]:mt-1.5 text-xs'
        : '[&:not(:first-child)]:mt-2.5'

  const inlineCodeClass =
    variant === 'thinking'
      ? 'px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[0.9em] font-mono not-italic'
      : 'rounded bg-neutral-100 dark:bg-neutral-800/60 text-[0.9em] font-mono px-1 py-0.5'

  const codeBlockClass =
    variant === 'thinking'
      ? 'rounded bg-neutral-100/60 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1 overflow-x-auto not-italic'
      : 'rounded bg-neutral-100 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-3 my-2 overflow-x-auto'

  return {
    p({ node, children, ...props }: any) {
      const firstChild = node?.children?.[0]
      if (firstChild && firstChild.tagName === 'code') {
        return <>{children}</>
      }
      return (
        <p className={paragraphClass} {...props}>
          {children}
        </p>
      )
    },
    code(props: any) {
      const { className, children, ...rest } = props || {}
      const isInline = !className || !className.includes('language-')

      if (isInline) {
        return (
          <code className={inlineCodeClass} {...rest}>
            {children}
          </code>
        )
      }

      return (
        <code className={codeBlockClass} {...rest}>
          {children}
        </code>
      )
    },
    pre(props: any) {
      return <pre className={variant === 'thinking' ? 'my-1 overflow-x-auto' : 'my-2 overflow-x-auto'} {...props} />
    },
    strong(props: any) {
      return <strong className={variant === 'thinking' ? 'font-semibold not-italic' : 'font-semibold'} {...props} />
    },
    em(props: any) {
      return <em className="italic" {...props} />
    },
    del(props: any) {
      return <del className="line-through" {...props} />
    },
    a(props: any) {
      const { href, children, ...rest } = props
      return (
        <a
          href={href}
          className="break-words text-blue-600 dark:text-blue-400 underline hover:text-blue-800 dark:hover:text-blue-300"
          target="_blank"
          rel="noopener noreferrer"
          {...rest}
        >
          {children}
        </a>
      )
    },
    blockquote(props: any) {
      return (
        <blockquote
          className="border-l-2 border-neutral-300 dark:border-neutral-600 pl-3 my-1.5 text-neutral-600 dark:text-neutral-300"
          {...props}
        />
      )
    },
    hr(props: any) {
      return <hr className="my-2 border-neutral-300 dark:border-neutral-600" {...props} />
    },
    ul(props: any) {
      return <ul className="list-disc list-outside my-1.5 ml-4 space-y-0.5" {...props} />
    },
    ol(props: any) {
      return <ol className="list-decimal list-outside my-1.5 ml-4 space-y-0.5" {...props} />
    },
    li(props: any) {
      return <li {...props} />
    },
  }
}

export function MarkdownMessage({
  text,
  variant = 'assistant',
  className,
  components,
  isStreaming = false,
}: MarkdownMessageProps) {
  const normalizedText = React.useMemo(() => normalizeCodeFences(text), [text])
  const defaultComponents = React.useMemo(() => createDefaultComponents(variant), [variant])
  const mergedComponents = React.useMemo(
    () => ({ ...defaultComponents, ...components }),
    [components, defaultComponents]
  )
  return (
    <div
      data-streaming={isStreaming ? 'streaming' : 'settled'}
      className={cn(
        // Break long unbreakable tokens (e.g. bare URLs) so they wrap
        // instead of overflowing the transcript horizontally.
        'break-words',
        variant === 'thinking'
          ? 'text-sm leading-relaxed text-(--chat-message-text)'
          : variant === 'compact'
            ? 'text-xs leading-relaxed text-neutral-800 dark:text-neutral-200'
            : 'text-sm leading-relaxed text-neutral-900 dark:text-neutral-100',
        className
      )}
    >
      <Streamdown
        mode="streaming"
        components={mergedComponents as never}
        remarkPlugins={[remarkGfm]}
        rehypePlugins={(isStreaming ? STREAMING_REHYPE_PLUGINS : SETTLED_REHYPE_PLUGINS) as never}
        isAnimating={isStreaming}
        parseIncompleteMarkdown={isStreaming}
        controls={false}
      >
        {normalizedText}
      </Streamdown>
    </div>
  )
}
