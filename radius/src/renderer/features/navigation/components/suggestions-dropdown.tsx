import { AnimatePresence, motion } from 'framer-motion'
import { Globe, Search } from 'lucide-react'
import { buildSearchUrl } from '@shared/navigation/intent'
import { parseGoogleSearchUrl, parseUrlSegments } from '@renderer/features/navigation/lib/url'
import { useRenderableFavicon } from '@renderer/shared/hooks/use-renderable-favicon'

export interface Suggestion {
  type: 'history' | 'search' | 'bookmark' | 'url' | 'current-page' | string
  url: string
  title: string
  description?: string
  matchId?: string
  requestId?: string
  fillIntoEdit?: string
  favicon?: string
}

export function buildSearchSuggestion(query: string): Suggestion {
  return {
    type: 'search',
    url: buildSearchUrl(query),
    title: query,
  }
}

interface SuggestionsDropdownProps {
  show: boolean
  suggestions: Suggestion[]
  selectedIndex: number
  inputValue: string
  onSelect: (item: Suggestion) => void
  onSetSelectedIndex: (index: number) => void
}

export function SuggestionsDropdown({
  show,
  suggestions,
  selectedIndex,
  inputValue,
  onSelect,
  onSetSelectedIndex,
}: SuggestionsDropdownProps) {
  if (!show || suggestions.length === 0) return null

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -3, scale: 0.995 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -3, scale: 0.995 }}
        transition={{ duration: 0.12, ease: 'easeOut' }}
        className="absolute left-0 right-0 top-0 z-10 overflow-hidden rounded-[24px] border border-(--theme-border-subtle) bg-(--theme-surface-input) px-[12px] pt-[3.5rem] pb-4 shadow-[0_24px_72px_rgba(15,23,42,0.14)]"
      >
        <div className="max-h-[320px] space-y-1 overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
          {suggestions.map((item, index) => (
            <SuggestionRow
              key={`${item.url}:${index}`}
              item={item}
              index={index}
              selectedIndex={selectedIndex}
              inputValue={inputValue}
              onSelect={onSelect}
              onSetSelectedIndex={onSetSelectedIndex}
            />
          ))}
        </div>
        <div className="mt-4 flex items-center justify-end">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const selected = selectedIndex >= 0 ? suggestions[selectedIndex] : null
              if (selected) onSelect(selected)
            }}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-(--theme-accent) px-5 text-sm font-semibold text-(--theme-accent-foreground) transition-colors hover:bg-(--theme-accent-strong)"
          >
            Go
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  )
}

function SuggestionRow({
  item,
  index,
  selectedIndex,
  inputValue,
  onSelect,
  onSetSelectedIndex,
}: {
  item: Suggestion
  index: number
  selectedIndex: number
  inputValue: string
  onSelect: (item: Suggestion) => void
  onSetSelectedIndex: (index: number) => void
}) {
  const isSelected = index === selectedIndex
  const googleQuery = parseGoogleSearchUrl(item.url)
  const isSearch = item.type === 'search' || Boolean(googleQuery)

  return (
    <button
      onClick={() => onSelect(item)}
      onMouseEnter={() => onSetSelectedIndex(index)}
      onMouseDown={(event) => event.preventDefault()}
      className={`flex min-h-11 w-full items-center gap-2 rounded-[12px] px-2 py-1 text-left transition-colors ${
        isSelected
          ? 'bg-(--theme-accent-soft) text-(--theme-fg-primary)'
          : 'text-(--theme-fg-secondary) hover:bg-(--theme-surface-hover) hover:text-(--theme-fg-primary)'
      }`}
    >
      <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        <SuggestionIcon item={item} isSearch={isSearch} isSelected={isSelected} />
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-3 py-1.5 pr-2">
        <div className={`min-w-0 flex-1 truncate text-sm ${isSelected ? 'font-medium' : ''}`}>
          <SuggestionContent
            item={item}
            isSearch={isSearch}
            googleQuery={googleQuery}
            inputValue={inputValue}
            isSelected={isSelected}
          />
        </div>
        {!isSearch && item.title && item.title !== item.url && (
          <span
            className={`max-w-[170px] truncate text-xs ${
              isSelected ? 'text-(--theme-fg-muted)' : 'text-(--theme-fg-disabled)'
            }`}
          >
            {item.title}
          </span>
        )}
      </div>
    </button>
  )
}

function SuggestionIcon({
  item,
  isSearch,
  isSelected,
}: {
  item: Suggestion
  isSearch: boolean
  isSelected: boolean
}) {
  const { faviconSrc, handleFaviconError } = useRenderableFavicon(item.favicon)

  if (isSearch) {
    return <Search className="size-3.5 text-(--theme-fg-muted)" strokeWidth={2.2} />
  }

  if (faviconSrc) {
    return (
      <img
        src={faviconSrc}
        alt=""
        className="size-3.5 shrink-0 rounded-sm"
        draggable={false}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={handleFaviconError}
      />
    )
  }

  return (
    <Globe
      className={`size-3.5 ${isSelected ? 'text-(--theme-fg-secondary)' : 'text-(--theme-fg-disabled)'}`}
    />
  )
}

function SuggestionContent({
  item,
  isSearch,
  googleQuery,
  inputValue,
  isSelected,
}: {
  item: Suggestion
  isSearch: boolean
  googleQuery: string | undefined
  inputValue: string
  isSelected: boolean
}) {
  if (isSearch) {
    const displayQuery = googleQuery || item.title
    return (
      <span className={isSelected ? 'text-(--theme-fg-primary)' : 'text-(--theme-fg-secondary)'}>
        {displayQuery}
        <span className={isSelected ? 'text-(--theme-fg-muted)' : 'text-(--theme-fg-disabled)'}>
          {' '}
          - {item.description || 'Search'}
        </span>
      </span>
    )
  }

  const segments = parseUrlSegments(item.url)
  const hostAndPath =
    (segments.host || '') +
    (segments.port || '') +
    (segments.path || '') +
    (segments.query || '') +
    (segments.hash || '')

  return (
    <>
      <span className={isSelected ? 'text-(--theme-fg-muted)' : 'text-(--theme-fg-disabled)'}>
        {segments.scheme}
      </span>
      <span className={isSelected ? 'text-(--theme-fg-primary)' : 'text-(--theme-fg-secondary)'}>
        <HighlightedText text={hostAndPath} query={inputValue} />
      </span>
    </>
  )
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>

  const needle = query.toLowerCase().trim().replace(/^https?:\/\//, '')
  if (!needle) return <>{text}</>

  const hay = text.toLowerCase()
  const idx = hay.indexOf(needle)
  if (idx === -1) return <>{text}</>

  return (
    <>
      {text.slice(0, idx)}
      <span className="font-semibold text-(--theme-fg-primary)">
        {text.slice(idx, idx + needle.length)}
      </span>
      {text.slice(idx + needle.length)}
    </>
  )
}
