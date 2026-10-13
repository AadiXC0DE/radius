import React from 'react'
import { X } from 'lucide-react'

import ContentViewport from '@renderer/features/contentview/components/content-viewport'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'

interface ReadAnythingSidePanelProps {
  open: boolean
  partition?: string
  onClose: () => void
}

export function ReadAnythingSidePanel({
  open,
  partition,
  onClose,
}: ReadAnythingSidePanelProps) {
  const { activeWebContents } = useTabs()
  const [surface, setSurface] = React.useState<ElectronWebContents | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open || !activeWebContents || activeWebContents.isDestroyed) {
      setSurface(null)
      return undefined
    }

    setError(null)
    const source = activeWebContents
    const nextSurface = window.webContents.create({
      partition,
      readAnythingSource: source,
      initialHydration: 'none',
    })
    setSurface(nextSurface)

    const handleSourceDestroyed = () => onClose()
    source.addEventListener('destroyed', handleSourceDestroyed, { once: true })

    return () => {
      source.removeEventListener('destroyed', handleSourceDestroyed)
      if (!nextSurface.isDestroyed) nextSurface.destroy()
      setSurface((current) => current === nextSurface ? null : current)
    }
  }, [activeWebContents, onClose, open, partition])

  return (
    <section
      aria-label="Read anything"
      className="flex h-full min-h-0 flex-col bg-[var(--pane-bg-solid)]"
      data-read-anything-panel=""
    >
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--browser-chrome-border)] px-3">
        <span className="text-sm font-medium text-[var(--browser-chrome-text)]">Read anything</span>
        <button
          type="button"
          className="flex size-7 items-center justify-center rounded-md text-[var(--browser-chrome-icon)] transition-colors hover:bg-[var(--browser-chrome-hover-bg)] hover:text-[var(--browser-chrome-icon-hover)]"
          aria-label="Close Read anything"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="relative min-h-0 flex-1">
        {surface ? (
          <ContentViewport
            key={surface.id}
            hostId={`read-anything:${surface.id}`}
            webContents={surface}
            allowchromewebui="true"
            className="h-full w-full"
            onBindError={(bindError) => {
              setError(bindError instanceof Error ? bindError.message : String(bindError))
            }}
          />
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-[var(--browser-chrome-text-muted)]">
            Select a page to open its reading view.
          </div>
        )}
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--pane-bg-solid)] px-6 text-center text-sm text-red-500">
            {error}
          </div>
        ) : null}
      </div>
    </section>
  )
}
