import * as React from 'react'
import { ReactRenderer } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'
import { Cuboid } from 'lucide-react'

import {
  type CommandSuggestionItem,
  type CommandSuggestionListRef,
} from '@inspector/chat-ui/composer'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'

import { buildSkillMentionContent } from './browser-shell-skill-command'
import type { SuggestionProps } from './browser-shell-suggestion-utils'

/**
 * ProseMirror plugin key for the `/` skill suggestion. Exposed so chat
 * surfaces (chat-surface, newtab) can ask the suggestion plugin "are
 * you active right now?" from their `isSendBlocked` / Enter-handling
 * hooks. Without this, the Enter key path through `ChatInput` would
 * intercept Enter before the suggestion plugin's `handleKeyDown` ever
 * runs, submitting just `/` instead of inserting the highlighted skill.
 */
export const browserShellSkillSuggestionPluginKey = new PluginKey('browserShellSkillSuggestion')

const MENU_GAP_PX = 8
const VIEWPORT_PADDING_PX = 8
const MENU_MAX_HEIGHT_PX = 320
const MENU_MIN_HEIGHT_PX = 140

const SkillCommandList = React.forwardRef<
  CommandSuggestionListRef,
  Pick<SuggestionProps<CommandSuggestionItem>, 'items' | 'command'>
>(function SkillCommandList(props, ref) {
  const { items, command } = props
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const itemRefs = React.useRef<(HTMLButtonElement | null)[]>([])
  const itemCount = items.length

  const selectItem = React.useCallback(
    (index: number) => {
      const item = items[index]
      if (item) command(item)
    },
    [command, items],
  )

  React.useEffect(() => {
    setSelectedIndex(0)
  }, [items])

  React.useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  React.useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        if (itemCount) {
          setSelectedIndex((selectedIndex + itemCount - 1) % itemCount)
        }
        return true
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        if (itemCount) {
          setSelectedIndex((selectedIndex + 1) % itemCount)
        }
        return true
      }

      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        selectItem(selectedIndex)
        return true
      }

      return false
    },
  }), [itemCount, selectItem, selectedIndex])

  return (
    <div
      data-browser-shell-skill-menu=""
      className="browser-shell-skill-menu"
      style={{ maxHeight: 'var(--browser-shell-skill-menu-max-height, 320px)' }}
      onMouseLeave={() => setSelectedIndex(0)}
    >
      <div className="browser-shell-skill-menu-heading">
        Skills
      </div>
      <div className="browser-shell-skill-menu-body">
        <div
          className="browser-shell-skill-menu-list"
          style={{ maxHeight: 'calc(var(--browser-shell-skill-menu-max-height, 320px) - 34px)' }}
        >
          {itemCount ? (
            items.map((item, index) => {
              const isSelected = index === selectedIndex
              const label = item.name?.trim() || item.id
              return (
                <button
                  type="button"
                  key={item.id}
                  ref={(element) => {
                    itemRefs.current[index] = element
                  }}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => selectItem(index)}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`browser-shell-skill-menu-item${isSelected ? ' is-selected' : ''}`}
                >
                  <Cuboid className="browser-shell-skill-menu-icon" strokeWidth={2.25} />
                  <span className="browser-shell-skill-menu-title" title={label}>
                    {label}
                  </span>
                  {item.description ? (
                    <span className="browser-shell-skill-menu-description" title={item.description}>
                      {item.description}
                    </span>
                  ) : null}
                </button>
              )
            })
          ) : (
            <div className="browser-shell-skill-menu-empty">
              No skills found
            </div>
          )}
        </div>
        <div className="browser-shell-skill-menu-fade" aria-hidden="true" />
      </div>
    </div>
  )
})

function getSkillMenuAnchor(editor: Editor): HTMLElement | null {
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

function positionFullWidthSkillMenu<TItem>(
  props: SuggestionProps<TItem>,
  element: HTMLElement,
): void {
  const anchor = getSkillMenuAnchor(props.editor)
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

function scheduleSkillMenuPosition<TItem>(
  props: SuggestionProps<TItem>,
  element: HTMLElement,
): void {
  positionFullWidthSkillMenu(props, element)
  requestAnimationFrame(() => positionFullWidthSkillMenu(props, element))
}

export type LoadSkillSuggestionItems = (query: string) => Promise<CommandSuggestionItem[]>

export function skillToCommandSuggestion(
  skill: BrowserShellSkillConfig,
  content?: string,
): CommandSuggestionItem {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    author: skill.author,
    content,
    isSkill: true,
    icon: Cuboid,
  }
}

async function loadBrowserShellSkillItems(query: string): Promise<CommandSuggestionItem[]> {
  const trimmed = query.trim().toLowerCase()
  const response = await window.browserShell.skills.load()
  if (!response.success || !response.skills) return []

  const skills = await Promise.all(
    response.skills.map(async (skill) => {
      let content: string | undefined
      try {
        const result = await window.browserShell.skills.get(skill.id)
        if (result.success) content = result.content
      } catch {
        // Preview content is optional.
      }
      return skillToCommandSuggestion(skill, content)
    }),
  )

  if (!trimmed) return skills
  return skills.filter((skill) => {
    return (
      skill.id.toLowerCase().includes(trimmed) ||
      skill.name?.toLowerCase().includes(trimmed) ||
      skill.description?.toLowerCase().includes(trimmed)
    )
  })
}

export function createSkillSlashCommandSuggestion(loadItems: LoadSkillSuggestionItems) {
  return {
    char: '/',
    pluginKey: browserShellSkillSuggestionPluginKey,
    startOfLine: false,
    command: ({
      editor,
      range,
      props,
    }: {
      editor: Editor
      range: { from: number; to: number }
      props: CommandSuggestionItem
    }) => {
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          buildSkillMentionContent(props),
          { type: 'text', text: ' ' },
        ])
        .run()
    },
    items: async ({ query }: { query?: string }): Promise<CommandSuggestionItem[]> => {
      return loadItems(query ?? '')
    },
    render: () => {
      let component: ReactRenderer | null = null
      let listRef: CommandSuggestionListRef | null = null

      const setListRef = (nextRef: CommandSuggestionListRef | null) => {
        listRef = nextRef
      }

      const destroyComponent = () => {
        component?.destroy()
        component = null
        listRef = null
      }

      const showMenu = (props: SuggestionProps<CommandSuggestionItem>) => {
        if (!component) {
          component = new ReactRenderer(SkillCommandList, {
            props: { ...props, ref: setListRef },
            editor: props.editor,
          })
          document.body.appendChild(component.element)
        } else {
          component.updateProps({ ...props, ref: setListRef })
        }
        if (component.element) scheduleSkillMenuPosition(props, component.element)
      }

      return {
        onStart: (props: SuggestionProps<CommandSuggestionItem>) => {
          showMenu(props)
        },
        onUpdate: (props: SuggestionProps<CommandSuggestionItem>) => {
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
            (component?.ref as CommandSuggestionListRef | null | undefined)?.onKeyDown(props) ??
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

export const slashCommandSuggestion = createSkillSlashCommandSuggestion(loadBrowserShellSkillItems)
