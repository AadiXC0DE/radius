import * as React from 'react'
import type { Components } from 'react-markdown'
import { Check, Copy } from 'lucide-react'

import { CodeBlock } from './CodeBlock'
import { FileTreeView, isFileTreeContent } from '../agent-items/FileTreeView'
import { getSetiIconData } from '../agent-items/setiFileIcon'
import { copyTextToClipboard } from '../helpers/copyTextToClipboard'
import { parseCodeReferenceLanguage } from '../helpers/markdownHelpers'
import { capOutputForDisplay } from '../tools/output-cap'

// Large fenced code blocks in assistant messages (whole-file dumps, generated
// configs) mount their full text into the transcript DOM and are a primary
// driver of the renderer's V8 memory-cage exhaustion crash. Cap what is mounted
// to a head + tail window by default; "Show full code" re-reveals the rest, and
// Copy always copies the complete code regardless of what is displayed.
const ASSISTANT_CODE_BLOCK_DISPLAY_CAP = {
  thresholdChars: 12_000,
  headChars: 8_000,
  tailChars: 2_000,
  headLines: 300,
  tailLines: 60,
  marker: '\n\n/* … code truncated for display — “Show full code” to see everything … */\n\n',
} as const

function formatCodeBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const SHELL_CODE_LANGUAGES = new Set(['bash', 'sh', 'shell', 'zsh', 'terminal', 'console'])
const BLOCK_COPY_BUTTON_CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-neutral-500 opacity-0 transition-colors hover:bg-black/5 hover:text-neutral-800 focus-visible:opacity-100 focus-visible:outline-none dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-neutral-100'

function positiveImageDimension(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

export interface AssistantMarkdownFileLink {
  filePath: string
  line?: number | null
}

export function isShellCodeLanguage(language?: string): boolean {
  return SHELL_CODE_LANGUAGES.has((language ?? '').trim().toLowerCase())
}

export function formatShellCommandSnippet(code: string): string {
  const trimmed = code.replace(/\s+$/g, '')
  if (!trimmed) return ''

  const lines = trimmed.split('\n')
  if (lines.some((line) => /^\s*(?:[$>%#❯])\s+/.test(line))) {
    return trimmed
  }

  return lines.map((line) => {
    const command = line.trim()
    return command ? `$ ${command}` : ''
  }).join('\n')
}

export function formatShellCommandCopyText(code: string): string {
  return code
    .replace(/\s+$/g, '')
    .split('\n')
    .map((line) => line.replace(/^(\s*)(?:[$>%#❯])\s+/, '$1'))
    .join('\n')
}

function languageFromPath(path?: string): string | undefined {
  if (!path) return undefined
  const lower = path.toLowerCase()
  if (lower.endsWith('.tsx')) return 'tsx'
  if (lower.endsWith('.ts')) return 'typescript'
  if (lower.endsWith('.jsx')) return 'jsx'
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.css')) return 'css'
  if (lower.endsWith('.scss') || lower.endsWith('.sass')) return 'scss'
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html'
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'markdown'
  if (lower.endsWith('.py')) return 'python'
  if (lower.endsWith('.rs')) return 'rust'
  if (lower.endsWith('.go')) return 'go'
  if (lower.endsWith('.sh') || lower.endsWith('.bash') || lower.endsWith('.zsh')) return 'bash'
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml'
  if (lower.endsWith('.toml')) return 'toml'
  if (lower.endsWith('.svg') || lower.endsWith('.xml')) return 'xml'
  if (lower.endsWith('.sql')) return 'sql'
  return undefined
}

function useBlockCopy(text: string) {
  const [copied, setCopied] = React.useState(false)
  const copyTimeoutRef = React.useRef<number | null>(null)

  const copy = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()

    void copyTextToClipboard(text).then((didCopy) => {
      if (!didCopy) return
      setCopied(true)
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current)
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopied(false)
        copyTimeoutRef.current = null
      }, 1200)
    }).catch(() => {})
  }, [copyTimeoutRef, text])

  return { copied, copy }
}

function SharedCodeBlock({
  code,
  language,
  displayName,
  badge,
}: {
  code: string
  language: string
  displayName?: string
  badge?: string
}) {
  const codeCopy = useBlockCopy(code)
  const [expanded, setExpanded] = React.useState(false)

  // Cap the mounted text for large code blocks; Copy still copies full `code`.
  const capped = React.useMemo(
    () => capOutputForDisplay(code, ASSISTANT_CODE_BLOCK_DISPLAY_CAP),
    [code],
  )
  const displayCode = expanded ? code : capped.text

  return (
    <div className="group/code relative my-2 overflow-hidden rounded-[14px] bg-neutral-100 px-3 pb-4 pt-2 text-neutral-600 dark:bg-neutral-800/80 dark:text-neutral-300">
      <div className="mb-3 flex items-center justify-between gap-2 text-sm leading-5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate">{displayName || language || 'Code'}</span>
          {badge ? (
            <span className="shrink-0 text-[11px] leading-4 text-neutral-500 dark:text-neutral-400">
              {badge}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {capped.truncated ? (
            <button
              type="button"
              className="shrink-0 cursor-pointer rounded px-1 text-[11px] leading-4 text-neutral-500 transition-colors hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-100"
              onClick={(event) => {
                event.stopPropagation()
                setExpanded((value) => !value)
              }}
            >
              {expanded ? 'Show less' : `Show full code (${formatCodeBytes(capped.originalLength)})`}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Copy code"
            className={`${BLOCK_COPY_BUTTON_CLASS} group-hover/code:opacity-100`}
            onClick={codeCopy.copy}
          >
            {codeCopy.copied ? <Check className="size-3.5" strokeWidth={1.8} /> : <Copy className="size-3.5" strokeWidth={1.8} />}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <CodeBlock
          code={displayCode}
          language={language}
          className="min-w-max"
          containerClassName="m-0"
          customStyle={{
            maxHeight: '18rem',
            borderRadius: 0,
            margin: 0,
            padding: 0,
            fontSize: '13px',
            lineHeight: '20px',
            background: 'transparent',
            overflowX: 'visible',
          }}
        />
      </div>
    </div>
  )
}

function ShellMarkdownBlock({ code }: { code: string }) {
  const shellText = React.useMemo(() => formatShellCommandSnippet(code), [code])
  const copyText = React.useMemo(() => formatShellCommandCopyText(code), [code])
  const shellCopy = useBlockCopy(copyText)

  return (
    <div className="group/shell relative my-2 overflow-hidden rounded-[14px] bg-neutral-100 px-3 pb-4 pt-2 text-neutral-600 dark:bg-neutral-800/80 dark:text-neutral-300">
      <div className="mb-3 flex items-center justify-between gap-2 text-sm leading-5">
        <span>Shell</span>
        <button
          type="button"
          aria-label="Copy shell commands"
          className={`${BLOCK_COPY_BUTTON_CLASS} group-hover/shell:opacity-100`}
          onClick={shellCopy.copy}
        >
          {shellCopy.copied ? <Check className="size-3.5" strokeWidth={1.8} /> : <Copy className="size-3.5" strokeWidth={1.8} />}
        </button>
      </div>
      <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[13px] leading-5 text-neutral-900 dark:text-neutral-100">{shellText}</pre>
    </div>
  )
}

function textFromReactNode(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textFromReactNode).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return textFromReactNode(node.props.children)
  }
  return ''
}

function AssistantFileLink({
  children,
  fileLink,
  href,
  onOpenHref,
  rest,
}: {
  children: React.ReactNode
  fileLink: AssistantMarkdownFileLink
  href: string | undefined
  onOpenHref?: (href: string) => boolean
  rest: Record<string, unknown>
}) {
  const { component: Icon } = getSetiIconData(fileLink.filePath)
  const childText = textFromReactNode(children)
  const shouldAppendLine = Boolean(fileLink.line && !/\(\s*line\s+\d+\s*\)/iu.test(childText))

  return (
    <a
      href={href}
      className="inline break-words text-[#339CFF] decoration-[#339CFF] underline-offset-2 no-underline hover:underline hover:decoration-dotted"
      target="_blank"
      rel="noopener noreferrer"
      data-chat-file-link=""
      {...rest}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
        if (!href || !onOpenHref?.(href)) return
        event.preventDefault()
      }}
    >
      <span
        className="mr-1.5 inline-flex size-[1.1em] items-center justify-center align-middle text-current"
        data-chat-file-link-icon=""
        aria-hidden="true"
      >
        <Icon className="size-[1.1em]" color="currentColor" fontSize="1.45em" />
      </span>
      {children}
      {shouldAppendLine ? ` (line ${fileLink.line})` : null}
    </a>
  )
}

export function createAssistantMarkdownComponents(options?: {
  inlineCodeRenderer?: (props: any) => React.ReactNode
  normalizeHref?: (href: string) => string
  fileLinkFromHref?: (href: string, normalizedHref: string) => AssistantMarkdownFileLink | null
  openFileHref?: (href: string) => boolean
}): Partial<Components> {
  return {
    p({ node, children, ...props }: any) {
      const firstChild = node?.children?.[0]
      if (firstChild && firstChild.tagName === 'code') {
        return <>{children}</>
      }
      return <p className="not-first:mt-2.5" {...props}>{children}</p>
    },
    code(props: any) {
      const { className, children, ...rest } = props || {}
      const isInline = !className || !className.includes('language-')
      const baseClassName = isInline
        ? 'rounded bg-neutral-100 px-1 py-0.5 font-mono text-[0.9em] dark:bg-neutral-800/60'
        : 'block overflow-x-auto rounded bg-neutral-200 p-3 font-mono text-[0.9em] dark:bg-neutral-800/60'
      const combinedClassName = [className, baseClassName].filter(Boolean).join(' ')

      if (isInline && options?.inlineCodeRenderer) {
        return options.inlineCodeRenderer({ className: combinedClassName, children, ...rest })
      }

      return <code className={combinedClassName} {...rest}>{children}</code>
    },
    pre(props: any) {
      const child = Array.isArray(props?.children) ? props.children[0] : props?.children
      const className: string | undefined = child?.props?.className
      const languageValue = className ? className.replace(/^language-/, '') : ''
      const codeContent: string = String(child?.props?.children ?? '')
      const meta = languageValue ? parseCodeReferenceLanguage(languageValue) : null

      if (meta) {
        const lang = languageFromPath(meta.filepath) ?? 'text'
        return (
          <SharedCodeBlock
            code={codeContent}
            language={lang}
            displayName={meta.filepath.split('/').pop() || meta.filepath}
            badge={`Lines ${meta.startLine}-${meta.endLine}`}
          />
        )
      }

      const treeLike = !languageValue || ['', 'text', 'plaintext', 'tree', 'directory', 'structure'].includes(languageValue.toLowerCase())
      if (treeLike && codeContent && isFileTreeContent(codeContent)) {
        return <FileTreeView content={codeContent} />
      }

      if (languageValue && codeContent && isShellCodeLanguage(languageValue)) {
        return <ShellMarkdownBlock code={codeContent} />
      }

      if (languageValue && codeContent) {
        return <SharedCodeBlock code={codeContent} language={languageValue} displayName={languageValue} />
      }

      return <pre className="my-2 overflow-x-auto" {...props} />
    },
    strong(props: any) {
      return <strong className="font-semibold" {...props} />
    },
    em(props: any) {
      return <em className="italic" {...props} />
    },
    del(props: any) {
      return <del className="line-through" {...props} />
    },
    a(props: any) {
      const { href, children, ...rest } = props
      const normalizedHref = typeof href === 'string' && options?.normalizeHref
        ? options.normalizeHref(href)
        : href
      const fileLink = typeof href === 'string' && typeof normalizedHref === 'string'
        ? options?.fileLinkFromHref?.(href, normalizedHref) ?? null
        : null
      if (fileLink) {
        return (
          <AssistantFileLink
            href={normalizedHref}
            fileLink={fileLink}
            onOpenHref={options?.openFileHref}
            rest={rest}
          >
            {children}
          </AssistantFileLink>
        )
      }
      return (
        <a
          href={normalizedHref}
          className="break-words text-(--chat-browser-link) underline hover:opacity-85"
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
          className="my-2 border-l-4 border-neutral-300 pl-4 italic text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
          {...props}
        />
      )
    },
    hr(props: any) {
      return <hr className="my-4 border-neutral-300 dark:border-neutral-700" {...props} />
    },
    img(props: any) {
      const { src, alt, width, height, ...rest } = props
      const intrinsicWidth = positiveImageDimension(width)
      const intrinsicHeight = positiveImageDimension(height)
      const hasIntrinsicSize = intrinsicWidth !== null && intrinsicHeight !== null
      const aspectRatio = hasIntrinsicSize ? intrinsicWidth / intrinsicHeight : 16 / 9
      const maxRenderedWidth = hasIntrinsicSize
        ? Math.min(intrinsicWidth, 360 * aspectRatio)
        : undefined
      // Reserve deterministic geometry before decode. The intrinsic bitmap is
      // used when the markdown source supplies dimensions; unknown images use
      // the shared 16:9 fallback so off-screen mounting/decoding cannot shift
      // the transcript.
      return (
        <span
          className="my-2 block max-h-[360px] max-w-full overflow-hidden rounded"
          style={{
            aspectRatio,
            width: maxRenderedWidth === undefined ? '100%' : `min(100%, ${maxRenderedWidth}px)`,
          }}
        >
          <img
            src={src}
            alt={alt}
            width={intrinsicWidth ?? undefined}
            height={intrinsicHeight ?? undefined}
            className="h-full w-full object-contain"
            loading="lazy"
            decoding="async"
            {...rest}
          />
        </span>
      )
    },
    table(props: any) {
      return (
        <div className="my-4 overflow-hidden rounded-md border-[0.5px] border-neutral-300 dark:border-neutral-700">
          <div className="overflow-x-auto">
            <table className="min-w-full border-separate border-spacing-0" {...props} />
          </div>
        </div>
      )
    },
    thead(props: any) {
      return <thead className="bg-neutral-100 dark:bg-neutral-800" {...props} />
    },
    tbody(props: any) {
      return <tbody className="[&_tr:last-child_td]:border-b-0" {...props} />
    },
    tr(props: any) {
      return <tr {...props} />
    },
    th(props: any) {
      return (
        <th
          className="border-b-[0.5px] border-r-[0.5px] border-neutral-300 px-4 py-2 text-left font-semibold first:border-l-0 last:border-r-0 dark:border-neutral-700"
          {...props}
        />
      )
    },
    td(props: any) {
      return (
        <td
          className="border-b-[0.5px] border-r-[0.5px] border-neutral-300 px-4 py-2 first:border-l-0 last:border-r-0 dark:border-neutral-700"
          {...props}
        />
      )
    },
    ul(props: any) {
      return <ul className="my-1 ml-6 list-outside list-disc space-y-0.5" {...props} />
    },
    ol(props: any) {
      return <ol className="my-1 ml-6 list-outside list-decimal space-y-0.5" {...props} />
    },
    li(props: any) {
      return <li {...props} />
    },
    h1({ children, ...props }: any) {
      return <h1 className="mb-2 text-lg font-semibold not-first:mt-4" {...props}>{children}</h1>
    },
    h2({ children, ...props }: any) {
      return <h2 className="mb-2 text-base font-semibold not-first:mt-4" {...props}>{children}</h2>
    },
    h3({ children, ...props }: any) {
      return <h3 className="mb-2 text-sm font-semibold not-first:mt-3" {...props}>{children}</h3>
    },
    h4({ children, ...props }: any) {
      return <h4 className="mb-1 text-xs font-semibold not-first:mt-3" {...props}>{children}</h4>
    },
    h5({ children, ...props }: any) {
      return <h5 className="mb-1 text-[11px] font-semibold not-first:mt-2" {...props}>{children}</h5>
    },
    h6({ children, ...props }: any) {
      return <h6 className="mb-1 text-[11px] font-semibold not-first:mt-2" {...props}>{children}</h6>
    },
  }
}
