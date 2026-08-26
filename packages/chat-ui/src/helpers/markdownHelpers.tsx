import * as React from 'react'
import type { Components } from 'react-markdown'

import { CodeBlock } from '../markdown/CodeBlock'

export type CodeReferenceMeta = {
  startLine: number
  endLine: number
  filepath: string
  filename: string
}

export function parseCodeReferenceLanguage(languageValue: string): CodeReferenceMeta | null {
  if (!languageValue) return null
  const match = languageValue.match(/^(\d+):(\d+):(.+)$/)
  if (!match) return null

  const startLine = parseInt(match[1], 10)
  const endLine = parseInt(match[2], 10)

  let filepath: string
  try {
    filepath = decodeURIComponent(match[3])
  } catch {
    filepath = match[3]
  }

  if (Number.isNaN(startLine) || Number.isNaN(endLine) || !filepath) {
    return null
  }

  return {
    startLine,
    endLine,
    filepath,
    filename: filepath.split('/').pop() || filepath,
  }
}

function encodeCodeReferenceSpaces(infoString: string): string {
  const match = infoString.match(/^(\d+:\d+:)(.+)$/)
  if (!match) return infoString
  return match[1] + match[2].replace(/ /g, '%20')
}

export function normalizeCodeFencesShared(text: string): string {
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
    return fence + '\n' + capturedText
  })
  normalized = normalized.replace(/(```)\n([-*#]|\d+\.)/g, '$1\n\n$2')

  return normalized
}

type CopyCodeButtonProps = {
  code: string
  inHeader?: boolean
  onHoverChange?: (isHovered: boolean) => void
  className?: string
}

export function CopyCodeButton({
  code,
  inHeader = false,
  onHoverChange,
  className = '',
}: CopyCodeButtonProps) {
  const [copied, setCopied] = React.useState(false)
  const copyTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleCopy = React.useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation()
      if (typeof navigator === 'undefined' || !navigator.clipboard) return

      await navigator.clipboard.writeText(code)
      setCopied(true)

      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }

      copyTimeoutRef.current = setTimeout(() => {
        setCopied(false)
        copyTimeoutRef.current = null
      }, 2000)
    },
    [code]
  )

  React.useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }
    }
  }, [])

  const content = copied ? 'Copied' : 'Copy'

  if (inHeader) {
    return (
      <button
        onClick={handleCopy}
        onMouseEnter={() => onHoverChange?.(true)}
        onMouseLeave={() => onHoverChange?.(false)}
        className={`rounded px-1.5 py-1 text-[10px] text-neutral-400 transition-colors opacity-0 group-hover/code:opacity-100 hover:text-neutral-600 dark:hover:text-neutral-200 ${className}`}
        aria-label="Copy code"
      >
        {content}
      </button>
    )
  }

  return (
    <button
      onClick={handleCopy}
      className={`absolute right-2 top-2 rounded-md px-1.5 py-1 text-[10px] text-neutral-400 transition-colors opacity-0 group-hover/code:opacity-100 hover:text-neutral-200 ${className}`}
      aria-label="Copy code"
    >
      {content}
    </button>
  )
}

export function CompactCodeBlock({
  code,
  language,
}: {
  code: string
  language: string
}) {
  return (
    <div className="group/code relative my-1.5 overflow-hidden rounded-md border border-neutral-300 bg-white text-[10px] dark:border-neutral-700 dark:bg-neutral-900">
      <CopyCodeButton code={code} className="opacity-0 group-hover/code:opacity-100" />
      <div className="overflow-x-auto overflow-y-hidden py-1.5 font-mono leading-4">
        <div className="min-w-max">
          <CodeBlock
            code={code}
            language={language}
            customStyle={{
              maxHeight: '12rem',
              borderRadius: 0,
              margin: 0,
              padding: '0 0.5rem',
              fontSize: '10px',
              lineHeight: '14px',
              background: 'transparent',
            }}
          />
        </div>
      </div>
    </div>
  )
}

export function createCompactMarkdownComponents(
  options?: {
    inlineCodeRenderer?: (props: any) => React.ReactNode
  }
): Partial<Components> {
  return {
    p({ node, children, ...props }: any) {
      const firstChild = node?.children?.[0]
      if (firstChild && firstChild.tagName === 'code') {
        return <>{children}</>
      }
      return (
        <p className="not-first:mt-1.5 text-xs" {...props}>
          {children}
        </p>
      )
    },
    code(props: any) {
      const { className, children, ...rest } = props || {}
      const isInline = !className || !className.includes('language-')
      const baseClassName = isInline
        ? 'rounded bg-neutral-100 dark:bg-neutral-800/60 text-[0.9em] font-mono px-1 py-0.5'
        : 'rounded bg-neutral-100 dark:bg-neutral-800/60 text-[0.9em] font-mono block p-2 my-1.5 overflow-x-auto'
      const combinedClassName = [className, baseClassName].filter(Boolean).join(' ')

      if (isInline && options?.inlineCodeRenderer) {
        return options.inlineCodeRenderer({
          className: combinedClassName,
          children,
          ...rest,
        })
      }

      return (
        <code className={combinedClassName} {...rest}>
          {children}
        </code>
      )
    },
    pre(props: any) {
      const child = Array.isArray(props?.children) ? props.children[0] : props?.children
      const className: string | undefined = child?.props?.className
      const languageValue = className ? className.replace(/^language-/, '') : ''
      const codeContent: string = String(child?.props?.children ?? '')
      const meta = languageValue ? parseCodeReferenceLanguage(languageValue) : null

      if (meta) {
        const lang = meta.filepath.split('.').pop() || 'text'
        return <CompactCodeBlock code={codeContent} language={lang} />
      }

      if (languageValue && codeContent) {
        return <CompactCodeBlock code={codeContent} language={languageValue} />
      }

      return <pre className="my-1.5 overflow-x-auto text-[10px]" {...props} />
    },
  }
}
