'use client'

import * as React from 'react'

export type MentionSuggestionListItem = {
  id: string
  label: string
  meta?: string
  icon?: React.ReactNode
}

type MentionSuggestionListProps<TItem extends MentionSuggestionListItem> = {
  items: TItem[]
  onSelect: (item: TItem) => void
  emptyLabel?: string
}

export type MentionSuggestionListRef = {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean
}

function MentionSuggestionListInner<TItem extends MentionSuggestionListItem>(
  {
    items,
    onSelect,
    emptyLabel = 'No result',
  }: MentionSuggestionListProps<TItem>,
  ref: React.ForwardedRef<MentionSuggestionListRef>,
) {
  const [selectedIndex, setSelectedIndex] = React.useState(0)

  const itemCount = items.length

  const selectItem = (index: number) => {
    const item = items[index]
    if (item) {
      onSelect(item)
    }
  }

  const upHandler = () => {
    if (!itemCount) return
    setSelectedIndex((selectedIndex + itemCount - 1) % itemCount)
  }

  const downHandler = () => {
    if (!itemCount) return
    setSelectedIndex((selectedIndex + 1) % itemCount)
  }

  const enterHandler = () => {
    if (!itemCount) return
    selectItem(selectedIndex)
  }

  React.useEffect(() => setSelectedIndex(0), [items])

  React.useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        upHandler()
        return true
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        downHandler()
        return true
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        enterHandler()
        return true
      }

      return false
    },
  }))

  return (
    <div className="relative flex max-h-[300px] w-[240px] flex-col overflow-auto rounded-md border border-[#ECEDED] bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
      {itemCount ? (
        items.map((item, index) => {
          const isSelected = index === selectedIndex
          return (
            <button
              type="button"
              key={item.id ?? index}
              onClick={() => selectItem(index)}
              className={`flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors ${
                isSelected
                  ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
                  : 'text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <div className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md bg-neutral-50 dark:bg-neutral-800/60">
                {item.icon}
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                <span className="truncate text-xs font-medium">{item.label}</span>
                {item.meta ? (
                  <span className="shrink-0 text-[10px] text-neutral-500 dark:text-neutral-400">
                    {item.meta}
                  </span>
                ) : null}
              </div>
            </button>
          )
        })
      ) : (
        <div className="px-2 py-1.5 text-sm text-neutral-400 dark:text-neutral-500">{emptyLabel}</div>
      )}
    </div>
  )
}

export const MentionSuggestionList = React.forwardRef(MentionSuggestionListInner) as <
  TItem extends MentionSuggestionListItem,
>(
  props: MentionSuggestionListProps<TItem> & { ref?: React.ForwardedRef<MentionSuggestionListRef> },
) => React.ReactElement
