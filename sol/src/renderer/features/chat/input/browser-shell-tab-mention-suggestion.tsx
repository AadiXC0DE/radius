import * as React from 'react'
import { Layers, LayoutGrid } from 'lucide-react'
import { ReactRenderer } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'

import {
  MentionSuggestionList,
  type MentionSuggestionListItem,
  type MentionSuggestionListRef,
} from '@inspector/chat-ui/composer'

import { BrowserShellTabFavicon } from './browser-shell-tab-favicon'
import {
  buildAllTabsMentionContent,
  buildBrowserTabMentionContent,
  buildTabGroupMentionContent,
  filterBrowserShellMentionTabs,
  syntheticMentionsForTabs,
  type BrowserShellMentionTab,
  type BrowserShellSyntheticMention,
} from './browser-shell-mention-tabs'
import {
  positionAbovePopover,
  type SuggestionProps,
} from './browser-shell-suggestion-utils'
import { hostOrUrl } from './browser-shell-url-labels'

type BrowserTabMentionItem = MentionSuggestionListItem &
  (
    | { kind: 'tab'; tab: BrowserShellMentionTab }
    | { kind: 'synthetic'; synthetic: BrowserShellSyntheticMention }
  )

type GetMentionTabs = () => readonly BrowserShellMentionTab[]
type GetSplitTabIds = () => readonly number[]

export const browserTabMentionPluginKey = new PluginKey('browserShellTabMention')

const BrowserTabMentionList = React.forwardRef<
  MentionSuggestionListRef,
  Pick<SuggestionProps<BrowserTabMentionItem>, 'items' | 'command'>
>(function BrowserTabMentionList(props, ref) {
  return (
    <MentionSuggestionList
      ref={ref}
      items={props.items}
      onSelect={props.command}
      emptyLabel="No open tabs match"
    />
  )
})

export function createBrowserTabMentionSuggestion(
  getMentionTabs: GetMentionTabs = () => [],
  getSplitTabIds: GetSplitTabIds = () => [],
  onActiveTabMentioned: () => void = () => {},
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
          : props.synthetic.kind === 'all-tabs'
            ? buildAllTabsMentionContent(props.synthetic)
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
      const tabs = filterBrowserShellMentionTabs(getMentionTabs(), query ?? '')
      const synthetic = syntheticMentionsForTabs(getMentionTabs(), getSplitTabIds())
      const trimmed = (query ?? '').trim().toLowerCase()
      const syntheticItems: BrowserTabMentionItem[] = synthetic
        .filter((s) => !trimmed || s.label.toLowerCase().includes(trimmed))
        .map((s) => ({
          id: s.kind === 'all-tabs' ? 'all-tabs' : s.groupId,
          label: s.label,
          meta: `${s.tabIds.length} tabs`,
          icon:
            s.kind === 'all-tabs' ? (
              <LayoutGrid className="h-3.5 w-3.5" />
            ) : (
              <Layers className="h-3.5 w-3.5" />
            ),
          kind: 'synthetic',
          synthetic: s,
        }))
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
      let listRef: MentionSuggestionListRef | null = null

      const setListRef = (nextRef: MentionSuggestionListRef | null) => {
        listRef = nextRef
      }

      const showMenu = (props: SuggestionProps<BrowserTabMentionItem>) => {
        if (!component) {
          component = new ReactRenderer(BrowserTabMentionList, {
            props: { ...props, ref: setListRef },
            editor: props.editor,
          })
          document.body.appendChild(component.element)
        } else {
          component.updateProps({ ...props, ref: setListRef })
        }
        if (component.element) positionAbovePopover(props, component.element)
      }

      const destroyComponent = () => {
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
            (component?.ref as MentionSuggestionListRef | null | undefined)?.onKeyDown(props) ??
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
