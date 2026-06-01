import * as React from 'react'
import { Check, Search } from 'lucide-react'

import { cn } from './cn'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

export interface SearchableMenuOption {
  id: string
  label: string
  description?: string
  icon?: React.ReactNode
}

export interface SearchableMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: React.ReactNode
  options: SearchableMenuOption[]
  selectedId?: string
  placeholder?: string
  onSelect: (id: string) => void
}

export function SearchableMenu({
  open,
  onOpenChange,
  trigger,
  options,
  selectedId,
  placeholder = 'Search',
  onSelect,
}: SearchableMenuProps) {
  const [query, setQuery] = React.useState('')
  const filteredOptions = React.useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) return options
    return options.filter((option) => {
      return (
        option.label.toLowerCase().includes(normalizedQuery) ||
        option.description?.toLowerCase().includes(normalizedQuery)
      )
    })
  }, [options, query])

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-80 p-2">
        <div className="relative mb-2">
          <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </div>
        <div className="max-h-64 overflow-y-auto">
          {filteredOptions.length === 0 ? (
            <div className="px-2 py-4 text-center text-sm text-muted-foreground">No results</div>
          ) : (
            filteredOptions.map((option) => {
              const isSelected = option.id === selectedId
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onSelect(option.id)}
                  className={cn(
                    'flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
                    isSelected && 'bg-accent text-accent-foreground'
                  )}
                >
                  <span className="mt-0.5 shrink-0">{isSelected ? <Check className="size-4" /> : option.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{option.label}</span>
                    {option.description ? (
                      <span className="block truncate text-xs text-muted-foreground">{option.description}</span>
                    ) : null}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
