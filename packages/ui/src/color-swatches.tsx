import * as React from 'react'

import { cn } from './cn'
import type { ColorSwatchesProps } from './color-picker.types'
import { selectChevronStyle } from './select-chevron-style'

export function ColorSwatches({
  colors = [],
  sources,
  selectedSourceId,
  onSourceChange,
  selectedColor,
  onSelect,
  label = 'On this page',
}: ColorSwatchesProps) {
  const [searchQuery, setSearchQuery] = React.useState('')
  const unwrapVarExpression = React.useCallback((value?: string) => {
    if (!value) return ''
    const match = value.trim().match(/^var\(\s*(--[\w-]+)\s*(?:,\s*.+)?\)$/)
    return match?.[1] ?? value
  }, [])

  const normalizedSources = React.useMemo(() => {
    if (sources && sources.length > 0) return sources
    return [{ id: 'default', label, swatches: colors.map((color) => ({ color, value: color, tokenName: undefined })) }]
  }, [sources, colors, label])

  const [localSourceId, setLocalSourceId] = React.useState(normalizedSources[0]?.id ?? 'default')
  const activeSourceId = selectedSourceId ?? localSourceId
  const activeSource = normalizedSources.find((source) => source.id === activeSourceId) ?? normalizedSources[0]
  const isTokenListSource = React.useMemo(
    () => (activeSource?.swatches ?? []).some((swatch) => Boolean(swatch.tokenName)),
    [activeSource]
  )

  const uniqueSwatches = React.useMemo(() => {
    const seen = new Set<string>()
    const swatches = activeSource?.swatches ?? []
    return swatches.filter((swatch) => {
      const normalized = `${(swatch.value || swatch.color).toUpperCase()}::${swatch.tokenName || ''}`
      if (seen.has(normalized)) return false
      seen.add(normalized)
      return true
    })
  }, [activeSource])

  const filteredSwatches = React.useMemo(() => {
    if (!isTokenListSource) return uniqueSwatches
    const query = searchQuery.trim().toLowerCase()
    if (!query) return uniqueSwatches
    return uniqueSwatches.filter((swatch) => {
      const name = (swatch.tokenName ?? '').toLowerCase()
      const value = unwrapVarExpression(swatch.value).toLowerCase()
      return name.includes(query) || value.includes(query)
    })
  }, [isTokenListSource, searchQuery, uniqueSwatches, unwrapVarExpression])

  const handleSourceChange = (nextSourceId: string) => {
    setLocalSourceId(nextSourceId)
    setSearchQuery('')
    onSourceChange?.(nextSourceId)
  }

  return (
    <div className="space-y-2">
      <select
        value={activeSource?.id}
        onChange={(event) => handleSourceChange(event.target.value)}
        style={selectChevronStyle}
        className={cn(
          'w-full cursor-pointer appearance-none rounded-md bg-neutral-100 pl-[8px] pr-[17px] py-[5px] text-xs text-neutral-700',
          'border border-neutral-200',
          'dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
        )}
      >
        {normalizedSources.map((source) => (
          <option key={source.id} value={source.id}>{source.label}</option>
        ))}
      </select>

      {isTokenListSource ? (
        <input
          type="text"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search tokens..."
          className={cn(
            'w-full rounded-md border border-neutral-200 bg-neutral-100 px-2 py-1.5 text-xs text-neutral-800 placeholder:text-neutral-400 focus:outline-none focus:ring-1 focus:ring-[#0D99FF]',
            'dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:placeholder:text-neutral-500'
          )}
        />
      ) : null}

      {isTokenListSource && filteredSwatches.length > 0 ? (
        <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
          {filteredSwatches.map((swatch, index) => (
            <button
              key={`${swatch.value || swatch.color}-${index}`}
              type="button"
              onClick={() => onSelect(swatch.color, swatch.value)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1 dark:hover:bg-neutral-800',
                selectedColor?.toUpperCase() === (swatch.value || swatch.color).toUpperCase() && 'ring-2 ring-blue-500 ring-offset-1'
              )}
            >
              <span
                className="size-4 shrink-0 rounded border border-black/10 dark:border-white/10"
                style={{ backgroundColor: swatch.color }}
              />
              <span className="min-w-0 flex-1 truncate text-xs text-neutral-800 dark:text-neutral-200">
                {(swatch.tokenName ?? unwrapVarExpression(swatch.value)) || swatch.color}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {!isTokenListSource && filteredSwatches.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {filteredSwatches.map((swatch, index) => (
            <button
              key={`${swatch.value || swatch.color}-${index}`}
              type="button"
              onClick={() => onSelect(swatch.color, swatch.value)}
              className={cn(
                'size-4 cursor-pointer rounded transition-all hover:scale-110 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1',
                selectedColor?.toUpperCase() === (swatch.value || swatch.color).toUpperCase() && 'ring-2 ring-blue-500 ring-offset-1'
              )}
              style={{ backgroundColor: swatch.color }}
            >
              {swatch.color.toLowerCase() === 'transparent' ? (
                <div
                  className="size-full rounded-md"
                  style={{
                    backgroundImage: `
                      linear-gradient(45deg, #ccc 25%, transparent 25%),
                      linear-gradient(-45deg, #ccc 25%, transparent 25%),
                      linear-gradient(45deg, transparent 75%, #ccc 75%),
                      linear-gradient(-45deg, transparent 75%, #ccc 75%)
                    `,
                    backgroundSize: '6px 6px',
                    backgroundPosition: '0 0, 0 3px, 3px -3px, -3px 0px',
                  }}
                />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {filteredSwatches.length === 0 ? (
        <p className="px-1 text-xs text-neutral-400 dark:text-neutral-500">
          {activeSource?.label === 'Design System'
            ? searchQuery.trim().length > 0
              ? 'No matching design-system colors'
              : 'No design-system colors found'
            : 'No colors found on this page'}
        </p>
      ) : null}
    </div>
  )
}
