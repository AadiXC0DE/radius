import * as React from 'react'
import { Check, Search, X } from 'lucide-react'

import { cn } from './cn'
import { DraggablePanel } from './draggable-panel'
import type { FontPickerProps } from './font-picker.types'
import {
  FONT_CATEGORIES,
  FONT_REGISTRY,
  getFontByName,
  getFontFamilyCSS,
  type FontDefinition,
  type FontCategory,
} from './font-registry'
import { preloadFonts, useFontLoader } from './use-font-loader'

const ITEM_HEIGHT = 32

export type { FontPickerProps } from './font-picker.types'

export function FontPicker({
  value,
  onChange,
  onClose,
  onPreview,
  initialPosition = { x: 100, y: 100 },
  className,
}: FontPickerProps) {
  const [searchQuery, setSearchQuery] = React.useState('')
  const [category, setCategory] = React.useState<FontCategory | 'all'>('all')
  const { loadFont, isLoaded } = useFontLoader()
  const listRef = React.useRef<HTMLDivElement>(null)
  const observerRef = React.useRef<IntersectionObserver | null>(null)
  const selectionMadeRef = React.useRef(false)

  const filteredFonts = React.useMemo(() => {
    let result = FONT_REGISTRY
    if (category !== 'all') result = result.filter((font) => font.category === category)
    if (!searchQuery) return result
    const query = searchQuery.toLowerCase()
    return result.filter((font) => font.name.toLowerCase().includes(query))
  }, [category, searchQuery])

  React.useEffect(() => {
    const initialFonts = filteredFonts.slice(0, 10).map((font) => font.name)
    if (value && !initialFonts.includes(value)) initialFonts.push(value)
    FONT_CATEGORIES.forEach((categoryDefinition) => {
      if (categoryDefinition.representativeFont && !initialFonts.includes(categoryDefinition.representativeFont)) {
        initialFonts.push(categoryDefinition.representativeFont)
      }
    })
    void preloadFonts(initialFonts)
  }, []) // intentional mount-only preload

  React.useEffect(() => {
    observerRef.current = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const fontName = entry.target.getAttribute('data-font-name')
            if (fontName) {
              void loadFont(fontName)
            }
          }
        })
      },
      { root: listRef.current, rootMargin: '100px 0px', threshold: 0 }
    )
    return () => observerRef.current?.disconnect()
  }, [loadFont])

  const registerFontElement = React.useCallback((element: HTMLElement | null, fontName: string) => {
    if (element && observerRef.current) {
      observerRef.current.observe(element)
      element.setAttribute('data-font-name', fontName)
    }
  }, [])

  React.useEffect(() => {
    if (!listRef.current || !value) return
    const selectedIndex = filteredFonts.findIndex((font) => font.name === value)
    if (selectedIndex >= 0) {
      listRef.current.scrollTop = Math.max(0, selectedIndex * ITEM_HEIGHT - 100)
    }
  }, []) // mount-only positioning

  return (
    <DraggablePanel
      isOpen={true}
      initialPosition={initialPosition}
      title="Fonts"
      onClose={onClose || (() => {})}
      width={220}
      showHeaderBorder={false}
      className={className}
    >
      <div className="border-b border-neutral-200 px-2 py-2 dark:border-neutral-700">
        <div className="flex items-center gap-2 rounded-md bg-neutral-100 px-2 ring-1 ring-neutral-200 focus-within:ring-[#0D99FF] dark:bg-neutral-800 dark:ring-neutral-700">
          <Search className="size-3.5 shrink-0 text-neutral-400 dark:text-neutral-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={value || 'Search fonts...'}
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[12px] text-neutral-900 placeholder:text-neutral-500 focus:outline-none dark:text-neutral-100 dark:placeholder:text-neutral-400"
            autoFocus
          />
          {searchQuery ? (
            <button type="button" onClick={() => setSearchQuery('')} className="p-0.5 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300">
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="px-2 py-2">
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value as FontCategory | 'all')}
          className="h-8 w-full rounded-md border border-neutral-200 bg-white px-2 text-[12px] text-neutral-700 outline-none focus-visible:ring-2 focus-visible:ring-[#0D99FF] dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
        >
          {FONT_CATEGORIES.map((categoryDefinition) => (
            <option key={categoryDefinition.value} value={categoryDefinition.value}>
              {categoryDefinition.label}
            </option>
          ))}
        </select>
      </div>

      <div ref={listRef} className="scrollbar-thin max-h-[280px] overflow-y-auto">
        {filteredFonts.map((font) => (
          <FontItem
            key={font.name}
            font={font}
            isSelected={font.name === value}
            isLoaded={isLoaded(font.name)}
            onClick={() => {
              selectionMadeRef.current = true
              onChange(font.name)
            }}
            onMouseEnter={() => onPreview?.(font.name)}
            onMouseLeave={() => {
              if (!selectionMadeRef.current) onPreview?.(null)
            }}
            registerRef={registerFontElement}
          />
        ))}
        {filteredFonts.length === 0 ? (
          <div className="px-3 py-4 text-center text-[12px] text-neutral-500">No fonts found</div>
        ) : null}
      </div>
    </DraggablePanel>
  )
}

interface FontItemProps {
  font: FontDefinition
  isSelected: boolean
  isLoaded: boolean
  onClick: () => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  registerRef: (element: HTMLElement | null, fontName: string) => void
}

function FontItem({
  font,
  isSelected,
  isLoaded,
  onClick,
  onMouseEnter,
  onMouseLeave,
  registerRef,
}: FontItemProps) {
  const ref = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    registerRef(ref.current, font.name)
  }, [font.name, registerRef])

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        'flex w-full items-center gap-2 px-3 text-left transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-800',
        isSelected && 'bg-neutral-50 dark:bg-neutral-800/50'
      )}
      style={{ height: ITEM_HEIGHT, fontFamily: isLoaded ? getFontFamilyCSS(font) : undefined }}
    >
      <span className="flex w-4 shrink-0 items-center justify-center">
        {isSelected ? <Check className="size-3.5 text-neutral-900 dark:text-neutral-100" strokeWidth={2} /> : null}
      </span>
      <span
        className={cn(
          'truncate text-[13px] text-neutral-900 dark:text-neutral-100',
          !isLoaded && font.source === 'google' && 'opacity-70'
        )}
      >
        {font.name}
      </span>
    </button>
  )
}

export function getFontFamilyCSSValue(fontName: string): string {
  const font = getFontByName(fontName)
  return font ? getFontFamilyCSS(font) : fontName
}
