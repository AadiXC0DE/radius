import * as React from 'react'
import type { Editor } from '@tiptap/react'

import type { SuggestionProps } from './browser-shell-suggestion-utils'

export type BrowserShellSuggestionMenuRow = {
  id: string
  title: string
  description?: string
  icon?: React.ReactNode
  /**
   * Section heading this row renders under. Rows sharing a heading group
   * together in list order; rows without one fall under the menu's default
   * `heading` prop.
   */
  heading?: string
  /** Grayed out and non-selectable (skipped by keyboard nav, click no-ops). */
  disabled?: boolean
}

export type BrowserShellSuggestionMenuRef = {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean
}

type BrowserShellSuggestionMenuProps<TItem> = Pick<SuggestionProps<TItem>, 'items' | 'command'> & {
  heading: string
  emptyLabel: string
  getRow: (item: TItem) => BrowserShellSuggestionMenuRow
  onSelectedItemChange?: (item: TItem | null) => void
}

const MENU_GAP_PX = 8
const VIEWPORT_PADDING_PX = 8
const MENU_MAX_HEIGHT_PX = 320
const MENU_MIN_HEIGHT_PX = 140

function BrowserShellSuggestionMenuInner<TItem>(
  props: BrowserShellSuggestionMenuProps<TItem>,
  ref: React.ForwardedRef<BrowserShellSuggestionMenuRef>,
) {
  const { command, emptyLabel, getRow, heading, items, onSelectedItemChange } = props
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([])
  const itemCount = items.length
  const rows = React.useMemo(() => items.map(getRow), [getRow, items])
  const enabledIndexes = React.useMemo(
    () => rows.reduce<number[]>((acc, row, index) => {
      if (!row.disabled) acc.push(index)
      return acc
    }, []),
    [rows],
  )
  // Selection never rests on a disabled row: clamp, then advance to the next
  // enabled row (wrapping) so a disabled leading section can't trap the cursor.
  const normalizedSelectedIndex = React.useMemo(() => {
    if (!itemCount) return 0
    const clamped = Math.min(selectedIndex, itemCount - 1)
    if (!rows[clamped]?.disabled) return clamped
    return enabledIndexes.find((index) => index >= clamped) ?? enabledIndexes[0] ?? clamped
  }, [enabledIndexes, itemCount, rows, selectedIndex])

  const emitSelectedItemChange = React.useCallback(
    (index: number) => {
      onSelectedItemChange?.(itemCount ? items[index] ?? items[0] ?? null : null)
    },
    [itemCount, items, onSelectedItemChange],
  )

  const selectItem = React.useCallback(
    (index: number) => {
      const item = items[index]
      if (item && !rows[index]?.disabled) command(item)
    },
    [command, items, rows],
  )

  const moveSelection = React.useCallback(
    (direction: 1 | -1) => {
      if (!enabledIndexes.length) return
      const position = enabledIndexes.indexOf(normalizedSelectedIndex)
      const nextPosition = position === -1
        ? 0
        : (position + direction + enabledIndexes.length) % enabledIndexes.length
      const nextIndex = enabledIndexes[nextPosition]
      setSelectedIndex(nextIndex)
      emitSelectedItemChange(nextIndex)
    },
    [emitSelectedItemChange, enabledIndexes, normalizedSelectedIndex],
  )

  const handleMenuKeyDown = React.useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        moveSelection(-1)
        return true
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        moveSelection(1)
        return true
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        // With nothing selectable (e.g. commands grayed out while streaming),
        // let Enter fall through to the composer's normal submit path.
        if (!enabledIndexes.length) return false
        event.preventDefault()
        event.stopPropagation()
        selectItem(normalizedSelectedIndex)
        return true
      }

      return false
    },
    [enabledIndexes, moveSelection, normalizedSelectedIndex, selectItem],
  )

  React.useEffect(() => {
    setSelectedIndex(0)
  }, [items])

  React.useEffect(() => {
    itemRefs.current[normalizedSelectedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [normalizedSelectedIndex])

  React.useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => handleMenuKeyDown(event),
  }), [handleMenuKeyDown])

  return (
    <div
      data-browser-shell-suggestion-menu=""
      data-browser-shell-skill-menu=""
      className="browser-shell-skill-menu"
      style={{ maxHeight: 'var(--browser-shell-skill-menu-max-height, 320px)' }}
    >
      <div className="browser-shell-skill-menu-body">
        <div
          className="browser-shell-skill-menu-list"
          style={{ maxHeight: 'calc(var(--browser-shell-skill-menu-max-height, 320px) - 8px)' }}
        >
          {itemCount ? (
            items.map((_, index) => {
              const isSelected = index === normalizedSelectedIndex
              const row = rows[index]
              const rowHeading = row.heading ?? heading
              const previousHeading = index > 0 ? rows[index - 1].heading ?? heading : null
              const rowButton = (
                <button
                  type="button"
                  key={row.id}
                  ref={(element) => {
                    itemRefs.current[index] = element
                  }}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={row.disabled || undefined}
                  onPointerDown={(event) => {
                    if (row.disabled) return
                    // The menu is portaled outside the editor. Keep pointer
                    // selection from blurring the editor and exiting TipTap's
                    // suggestion lifecycle before the click can select a row.
                    event.preventDefault()
                  }}
                  onClick={() => selectItem(index)}
                  onMouseEnter={() => {
                    if (row.disabled) return
                    setSelectedIndex(index)
                    emitSelectedItemChange(index)
                  }}
                  className={`browser-shell-skill-menu-item${isSelected ? ' is-selected' : ''}${row.disabled ? ' is-disabled' : ''}`}
                >
                  <span className="browser-shell-skill-menu-icon" aria-hidden="true">
                    {row.icon}
                  </span>
                  <span className="browser-shell-skill-menu-title" title={row.title}>
                    {row.title}
                  </span>
                  {row.description ? (
                    <span className="browser-shell-skill-menu-description" title={row.description}>
                      {row.description}
                    </span>
                  ) : null}
                </button>
              )
              if (rowHeading === previousHeading) return rowButton
              return (
                <React.Fragment key={`${rowHeading}-${row.id}`}>
                  <div className={`browser-shell-skill-menu-heading${index > 0 ? ' is-follow-on' : ''}`}>
                    {rowHeading}
                  </div>
                  {rowButton}
                </React.Fragment>
              )
            })
          ) : (
            <>
              <div className="browser-shell-skill-menu-heading">
                {heading}
              </div>
              <div className="browser-shell-skill-menu-empty">
                {emptyLabel}
              </div>
            </>
          )}
        </div>
        <div className="browser-shell-skill-menu-fade" aria-hidden="true" />
      </div>
    </div>
  )
}

export const BrowserShellSuggestionMenu = React.forwardRef(BrowserShellSuggestionMenuInner) as <TItem>(
  props: BrowserShellSuggestionMenuProps<TItem> & { ref?: React.ForwardedRef<BrowserShellSuggestionMenuRef> },
) => React.ReactElement

function getSuggestionMenuAnchor(editor: Editor): HTMLElement | null {
  const editorElement = editor.view.dom as HTMLElement | null
  return (
    editorElement?.closest('[data-chat-input-shell]') as HTMLElement | null
  ) ?? (
    editorElement?.closest('.newtab-composer-shell') as HTMLElement | null
  ) ?? (
    editorElement?.closest('.browser-shell-chat-composer-stack') as HTMLElement | null
  ) ?? (
    editorElement?.closest('.newtab-card-wrap') as HTMLElement | null
  ) ?? (
    editorElement?.closest('[data-chat-input-drop-zone]') as HTMLElement | null
  ) ?? editorElement
}

function positionBrowserShellSuggestionMenu<TItem>(
  props: SuggestionProps<TItem>,
  element: HTMLElement,
): void {
  const anchor = getSuggestionMenuAnchor(props.editor)
  const rect = anchor?.getBoundingClientRect() ?? props.clientRect?.()
  if (!rect) return

  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const left = Math.max(VIEWPORT_PADDING_PX, rect.left)
  const width = Math.max(0, Math.min(rect.width, viewportWidth - left - VIEWPORT_PADDING_PX))
  const availableAbove = Math.max(
    MENU_MIN_HEIGHT_PX,
    rect.top - VIEWPORT_PADDING_PX - MENU_GAP_PX,
  )
  const maxHeight = Math.min(MENU_MAX_HEIGHT_PX, availableAbove)

  element.style.position = 'fixed'
  element.style.left = `${left}px`
  element.style.width = `${width}px`
  element.style.setProperty('--browser-shell-skill-menu-max-height', `${maxHeight}px`)
  element.style.zIndex = '100000'

  const measuredHeight = Math.min(element.offsetHeight || maxHeight, maxHeight)
  const top = Math.max(
    VIEWPORT_PADDING_PX,
    Math.min(viewportHeight - measuredHeight - VIEWPORT_PADDING_PX, rect.top - measuredHeight - MENU_GAP_PX),
  )
  element.style.top = `${top}px`
}

export function scheduleBrowserShellSuggestionMenuPosition<TItem>(
  props: SuggestionProps<TItem>,
  element: HTMLElement,
): void {
  positionBrowserShellSuggestionMenu(props, element)
  requestAnimationFrame(() => positionBrowserShellSuggestionMenu(props, element))
}
