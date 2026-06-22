import * as React from 'react'
import type { CSSProperties, HTMLProps } from 'react'

type GetLineProps = (lineNumber: number, isDarkMode: boolean) => HTMLProps<HTMLElement>

type CodeBlockProps = {
  code: string
  language?: string
  wrapLongLines?: boolean
  className?: string
  containerClassName?: string
  customStyle?: CSSProperties
  getLineProps?: GetLineProps
}

function useIsDarkMode() {
  const [isDarkMode, setIsDarkMode] = React.useState(() => {
    if (typeof document === 'undefined') return false
    return document.documentElement.classList.contains('dark')
  })

  React.useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const update = () => setIsDarkMode(root.classList.contains('dark'))
    update()
    if (typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => update())
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  return isDarkMode
}

function normalizeLanguage(language?: string) {
  if (!language) return 'text'
  const trimmed = language.trim().toLowerCase()
  if (!trimmed.length) return 'text'
  if (['html', 'htm', 'xhtml'].includes(trimmed)) return 'markup'
  if (['react', 'jsx', 'javascriptreact'].includes(trimmed)) return 'jsx'
  if (['tsx', 'typescriptreact'].includes(trimmed)) return 'tsx'
  if (trimmed === 'svg') return 'xml'
  if (trimmed === 'shell') return 'bash'
  return trimmed
}

export function CodeBlock({
  code,
  language,
  wrapLongLines = false,
  className,
  containerClassName = 'my-1.5',
  customStyle,
  getLineProps,
}: CodeBlockProps) {
  const isDarkMode = useIsDarkMode()
  const mergedStyle = React.useMemo(() => {
    const base: CSSProperties = {
      margin: 0,
      borderRadius: '0.5rem',
      padding: '0.75rem 0.9rem',
      fontSize: '0.75rem',
      lineHeight: 1.5,
      background: 'var(--code-block-bg)',
      overflowX: 'auto',
      maxHeight: '18rem',
      border: 'none',
      boxShadow: 'none',
    }
    return { ...base, ...customStyle }
  }, [customStyle])

  const lines = React.useMemo(() => code.split('\n'), [code])

  return (
    <div className={containerClassName}>
      <pre
        className={className}
        style={{
          ...mergedStyle,
          whiteSpace: wrapLongLines ? 'pre-wrap' : 'pre',
          color: isDarkMode ? '#f5f5f5' : '#171717',
        }}
        data-language={normalizeLanguage(language)}
      >
        <code
          style={{
            fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
            fontSize: 'inherit',
          }}
        >
          {getLineProps
            ? lines.map((line, index) => (
                <div key={index} {...(getLineProps(index + 1, isDarkMode) as React.HTMLAttributes<HTMLDivElement>)}>
                  {line}
                </div>
              ))
            : code}
        </code>
      </pre>
    </div>
  )
}
