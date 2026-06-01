import * as React from 'react'
import { LayoutGrid, List, Search } from 'lucide-react'

import { cn } from './cn'
import type { LibrarySource } from './color-picker.types'
import { selectChevronStyle } from './select-chevron-style'

export interface LibrariesPanelProps {
  sources?: LibrarySource[]
  selectedColor?: string
  selectedValue?: string
  initialSourceId?: string
  onSelect: (color: string, value?: string) => void
}

const unwrapVarExpression = (value?: string): string => {
  if (!value) return ''
  const match = value.trim().match(/^var\(\s*(--[\w-]+)\s*(?:,\s*.+)?\)$/)
  return match?.[1] ?? value
}

export function LibrariesPanel({
  sources = [],
  selectedColor,
  selectedValue,
  initialSourceId,
  onSelect,
}: LibrariesPanelProps) {
  const [searchQuery, setSearchQuery] = React.useState('')
  const [viewMode, setViewMode] = React.useState<'list' | 'grid'>('list')
  const normalizedSources = React.useMemo(() => sources.filter((source) => source.entries.length > 0), [sources])
  const normalizedSelectedValue = React.useMemo(() => (selectedValue ?? '').trim().toUpperCase(), [selectedValue])

  const getDefaultSourceId = React.useCallback((allSources: LibrarySource[]) => {
    if (initialSourceId && allSources.some((source) => source.id === initialSourceId)) return initialSourceId
    const designSystemSource = allSources.find((source) => source.id === 'design-system')
    if (designSystemSource) return designSystemSource.id
    const tailwindSource = allSources.find((source) => source.id === 'tailwind')
    if (tailwindSource) return tailwindSource.id
    return allSources[0]?.id ?? ''
  }, [initialSourceId])

  const [selectedSourceId, setSelectedSourceId] = React.useState(() => getDefaultSourceId(normalizedSources))

  React.useEffect(() => {
    if (!normalizedSources.some((source) => source.id === selectedSourceId)) {
      setSelectedSourceId(getDefaultSourceId(normalizedSources))
    }
  }, [selectedSourceId, normalizedSources, getDefaultSourceId])

  const activeSource = React.useMemo(
    () => normalizedSources.find((source) => source.id === selectedSourceId) ?? normalizedSources[0],
    [normalizedSources, selectedSourceId]
  )
  const sourceEntries = React.useMemo(() => {
    if (!activeSource) return []
    const seen = new Set<string>()
    return activeSource.entries.filter((entry) => {
      const key = `${entry.label}::${entry.value}`.toUpperCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [activeSource])

  const filteredColors = React.useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return sourceEntries
    return sourceEntries.filter((entry) => {
      const label = (entry.label || '').toLowerCase()
      const value = unwrapVarExpression(entry.value).toLowerCase()
      const resolved = (entry.color || '').toLowerCase()
      return label.includes(query) || value.includes(query) || resolved.includes(query)
    })
  }, [sourceEntries, searchQuery])

  const isEntrySelected = React.useCallback((entry: (typeof filteredColors)[number]) => {
    if (normalizedSelectedValue) {
      const normalizedLabel = (entry.label || '').trim().toUpperCase()
      const normalizedValue = unwrapVarExpression(entry.value).trim().toUpperCase()
      if (
        normalizedSelectedValue === normalizedLabel ||
        normalizedSelectedValue === normalizedValue ||
        normalizedSelectedValue === entry.value.trim().toUpperCase()
      ) {
        return true
      }
    }
    return selectedColor?.toUpperCase() === entry.value.toUpperCase() || selectedColor?.toUpperCase() === entry.color.toUpperCase()
  }, [normalizedSelectedValue, selectedColor])

  const listContainerRef = React.useRef<HTMLDivElement>(null)
  const gridContainerRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const container = viewMode === 'list' ? listContainerRef.current : gridContainerRef.current
    if (!container) return
    const selectedEl = container.querySelector<HTMLElement>('[data-library-selected=\"true\"]')
    if (!selectedEl) return
    const containerRect = container.getBoundingClientRect()
    const selectedRect = selectedEl.getBoundingClientRect()
    const targetScrollTop = container.scrollTop + (selectedRect.top - containerRect.top) - (containerRect.height / 2 - selectedRect.height / 2)
    container.scrollTo({ top: Math.max(0, targetScrollTop), behavior: 'auto' })
  }, [viewMode, filteredColors, selectedSourceId])

  return (
    <div className="pb-2 pt-0">
      <div className="border-b border-neutral-200 px-2 py-2 dark:border-neutral-700">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-neutral-400 dark:text-neutral-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search"
            className="w-full border-0 bg-transparent py-1 pl-7 pr-1 text-xs text-neutral-800 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-200 dark:placeholder:text-neutral-500"
          />
        </div>
      </div>

      {normalizedSources.length > 0 ? (
        <div className="border-b border-neutral-200 px-2 py-2 dark:border-neutral-700">
          <div className="flex items-center justify-between">
            <div className="w-[130px]">
              <select
                value={activeSource?.id ?? ''}
                onChange={(event) => setSelectedSourceId(event.target.value)}
                style={selectChevronStyle}
                className={cn(
                  'h-7 w-full cursor-pointer appearance-none rounded-md border border-neutral-200 bg-white pl-2 pr-6 text-xs text-neutral-700 focus:outline-none',
                  'dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                )}
              >
                {normalizedSources.map((source) => (
                  <option key={source.id} value={source.id}>{source.label}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => setViewMode((previous) => previous === 'list' ? 'grid' : 'list')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-transparent text-black hover:bg-transparent dark:text-black"
              aria-label={viewMode === 'list' ? 'Switch to grid layout' : 'Switch to list layout'}
            >
              {viewMode === 'list' ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
            </button>
          </div>
        </div>
      ) : null}

      <div className="px-2 py-2">
        {normalizedSources.length === 0 ? (
          <p className="px-1 py-4 text-xs text-neutral-400 dark:text-neutral-500">No libraries available</p>
        ) : filteredColors.length > 0 ? (
          viewMode === 'list' ? (
            <div ref={listContainerRef} className="-mx-2 max-h-52 overflow-y-auto py-1 scrollbar-transparent">
              {filteredColors.map((entry) => {
                const isSelected = isEntrySelected(entry)
                return (
                  <button
                    key={`${entry.label}-${entry.value}`}
                    type="button"
                    onClick={() => onSelect(entry.color, entry.value)}
                    data-library-selected={isSelected ? 'true' : 'false'}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-none px-2 py-1.5 text-left hover:bg-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-inset dark:hover:bg-neutral-800',
                      isSelected && 'bg-neutral-100 dark:bg-neutral-800'
                    )}
                    title={`${entry.label} (${unwrapVarExpression(entry.value)})`}
                  >
                    <span className="size-4 shrink-0 rounded border border-black/10 dark:border-white/10" style={{ backgroundColor: entry.color }} />
                    <span className="min-w-0 truncate text-xs text-neutral-800 dark:text-neutral-200">{entry.label}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div ref={gridContainerRef} className="-mx-2 max-h-52 overflow-y-auto px-2 py-1 scrollbar-transparent">
              <div className="flex flex-wrap gap-2">
                {filteredColors.map((entry) => {
                  const isSelected = isEntrySelected(entry)
                  return (
                    <button
                      key={`grid-${entry.label}-${entry.value}`}
                      type="button"
                      onClick={() => onSelect(entry.color, entry.value)}
                      data-library-selected={isSelected ? 'true' : 'false'}
                      className={cn(
                        'size-7 rounded-md border border-black/10 transition-transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 dark:border-white/10',
                        isSelected && 'ring-2 ring-blue-500 ring-offset-1'
                      )}
                      style={{ backgroundColor: entry.color }}
                      title={`${entry.label} (${unwrapVarExpression(entry.value)})`}
                    />
                  )
                })}
              </div>
            </div>
          )
        ) : (
          <p className="px-1 py-4 text-xs text-neutral-400 dark:text-neutral-500">
            {searchQuery.trim() ? 'No matching colors' : 'No colors found'}
          </p>
        )}
      </div>
    </div>
  )
}
