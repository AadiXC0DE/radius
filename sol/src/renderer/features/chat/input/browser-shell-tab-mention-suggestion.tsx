import * as React from 'react'
import { Layers } from 'lucide-react'
import { ReactRenderer } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'

import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import {
  buildBrowserTabMentionContent,
  buildTabGroupMentionContent,
  filterBrowserShellMentionTabs,
  syntheticMentionsForTabs,
  type BrowserShellMentionTab,
  type BrowserShellVisibleSyntheticMention,
} from './browser-shell-mention-tabs'
import {
  getSuggestionPluginState,
  isCurrentSuggestionState,
  type SuggestionProps,
} from './browser-shell-suggestion-utils'
import {
  BrowserShellSuggestionMenu,
  type BrowserShellSuggestionMenuRef,
  type BrowserShellSuggestionMenuRow,
  scheduleBrowserShellSuggestionMenuPosition,
} from './browser-shell-suggestion-menu'
import { hostOrUrl } from './browser-shell-url-labels'

type BrowserTabMentionItem = {
  id: string
  label: string
  meta?: string
  icon?: React.ReactNode
} &
  (
    | { kind: 'tab'; tab: BrowserShellMentionTab }
    | { kind: 'synthetic'; synthetic: BrowserShellVisibleSyntheticMention }
  )

type GetMentionTabs = () => readonly BrowserShellMentionTab[]
type GetSplitTabIds = () => readonly number[]

export const browserTabMentionPluginKey = new PluginKey('browserShellTabMention')

function tabMentionMenuRow(item: BrowserTabMentionItem): BrowserShellSuggestionMenuRow {
  return {
    id: item.id,
    title: item.label,
    description: item.meta,
    icon: item.icon,
  }
}

function previewTabIdForMentionItem(item: BrowserTabMentionItem | null | undefined): number | null {
  return item?.kind === 'tab' ? item.tab.tabId : null
}

const BrowserTabMentionList = React.forwardRef<
  BrowserShellSuggestionMenuRef,
  Pick<SuggestionProps<BrowserTabMentionItem>, 'items' | 'command'> & {
    onMentionTabPreviewChange: (tabId: number | null) => void
  }
>(function BrowserTabMentionList(props, ref) {
  const { command, items, onMentionTabPreviewChange } = props
  const handleSelectedItemChange = React.useCallback((item: BrowserTabMentionItem | null) => {
    onMentionTabPreviewChange(previewTabIdForMentionItem(item))
  }, [onMentionTabPreviewChange])

  return (
    <BrowserShellSuggestionMenu
      ref={ref}
      items={items}
      command={command}
      heading="Tabs"
      emptyLabel="No open tabs match"
      getRow={tabMentionMenuRow}
      onSelectedItemChange={handleSelectedItemChange}
    />
  )
})

export function createBrowserTabMentionSuggestion(
  getMentionTabs: GetMentionTabs = () => [],
  getSplitTabIds: GetSplitTabIds = () => [],
  onActiveTabMentioned: () => void = () => {},
  onMentionTabPreviewChange: (tabId: number | null) => void = () => {},
) {
  return {
    char: '@',
    pluginKey: browserTabMentionPluginKey,
    startOfLine: false,
    command: ({
      editor,
      range,
      props,
    }: {
      editor: Editor
      range: { from: number; to: number }
      props: BrowserTabMentionItem
    }) => {
      const node =
        props.kind === 'tab'
          ? buildBrowserTabMentionContent(props.tab)
          : buildTabGroupMentionContent(props.synthetic)
      editor.chain()
        .focus()
        .insertContentAt(range, [
          node,
          { type: 'text', text: ' ' },
        ])
        .setTextSelection(range.from + 2)
        .run()
      window.getSelection()?.collapseToEnd()
      // Mentioning the active tab is the user's "re-attach" affordance for
      // the auto-attached current-tab card. Clear the dismissed flag so the
      // PageReferenceCard reappears above the composer.
      if (props.kind === 'tab' && props.tab.active) {
        onActiveTabMentioned()
      }
    },
    items: ({ query }: { query?: string }): BrowserTabMentionItem[] => {
      const rawTabs = getMentionTabs()
      const splitTabIds = getSplitTabIds()
      const tabs = filterBrowserShellMentionTabs(rawTabs, query ?? '')
      const synthetic = syntheticMentionsForTabs(rawTabs, splitTabIds)
      const trimmed = (query ?? '').trim().toLowerCase()
      const syntheticItems: BrowserTabMentionItem[] = []
      for (const s of synthetic) {
        if (trimmed && !s.label.toLowerCase().includes(trimmed)) continue
        syntheticItems.push({
          id: s.groupId,
          label: s.label,
          meta: `${s.tabIds.length} tabs`,
          icon: <Layers className="h-3.5 w-3.5" />,
          kind: 'synthetic',
          synthetic: s,
        })
      }
      const tabItems: BrowserTabMentionItem[] = tabs.map((tab) => {
        const label = tab.title?.trim() || tab.url || `Tab ${tab.tabId}`
        return {
          id: `tab:${tab.tabId}`,
          label,
          meta: hostOrUrl(tab.url),
          icon: (
            <BrowserShellTabFavicon
              favicon={tab.favicon}
              imageClassName="h-3 w-3 rounded-sm"
              fallbackClassName="h-3 w-3 text-blue-500"
            />
          ),
          kind: 'tab',
          tab,
        }
      })
      return [...syntheticItems, ...tabItems]
    },
    render: () => {
      let component: ReactRenderer | null = null
      let listRef: BrowserShellSuggestionMenuRef | null = null

      const setListRef = (nextRef: BrowserShellSuggestionMenuRef | null) => {
        listRef = nextRef
      }

      const showMenu = (props: SuggestionProps<BrowserTabMentionItem>) => {
        const suggestionState = getSuggestionPluginState(props, browserTabMentionPluginKey)
        if (!isCurrentSuggestionState(props, suggestionState)) {
          if (suggestionState?.active !== true) destroyComponent()
          return
        }

        onMentionTabPreviewChange(previewTabIdForMentionItem(props.items[0]))
        if (!component) {
          component = new ReactRenderer(BrowserTabMentionList, {
            props: { ...props, ref: setListRef, onMentionTabPreviewChange },
            editor: props.editor,
          })
          document.body.appendChild(component.element)
        } else {
          component.updateProps({ ...props, ref: setListRef, onMentionTabPreviewChange })
        }
        if (component.element) scheduleBrowserShellSuggestionMenuPosition(props, component.element)
      }

      const destroyComponent = () => {
        onMentionTabPreviewChange(null)
        component?.destroy()
        component = null
        listRef = null
      }

      return {
        onStart: (props: SuggestionProps<BrowserTabMentionItem>) => {
          showMenu(props)
        },
        onUpdate: (props: SuggestionProps<BrowserTabMentionItem>) => {
          showMenu(props)
        },
        onKeyDown: (props: { event: KeyboardEvent }) => {
          if (props.event.key === 'Escape') {
            props.event.preventDefault()
            props.event.stopPropagation()
            destroyComponent()
            return true
          }
          return (
            listRef?.onKeyDown(props) ??
            (component?.ref as BrowserShellSuggestionMenuRef | null | undefined)?.onKeyDown(props) ??
            false
          )
        },
        onExit: () => {
          destroyComponent()
        },
      }
    },
  }
}
