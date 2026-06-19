import * as React from 'react'
import { ReactRenderer } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'
import { Cuboid } from 'lucide-react'

import type { CommandSuggestionItem } from '@inspector/chat-ui/composer'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'

import { buildSkillMentionContent } from './browser-shell-skill-command'
import type { SuggestionProps } from './browser-shell-suggestion-utils'
import {
  BrowserShellSuggestionMenu,
  type BrowserShellSuggestionMenuRef,
  type BrowserShellSuggestionMenuRow,
  scheduleBrowserShellSuggestionMenuPosition,
} from './browser-shell-suggestion-menu'

/**
 * ProseMirror plugin key for the `/` skill suggestion. Exposed so chat
 * surfaces (chat-surface, newtab) can ask the suggestion plugin "are
 * you active right now?" from their `isSendBlocked` / Enter-handling
 * hooks. Without this, the Enter key path through `ChatInput` would
 * intercept Enter before the suggestion plugin's `handleKeyDown` ever
 * runs, submitting just `/` instead of inserting the highlighted skill.
 */
export const browserShellSkillSuggestionPluginKey = new PluginKey('browserShellSkillSuggestion')

function skillSuggestionMenuRow(item: CommandSuggestionItem): BrowserShellSuggestionMenuRow {
  const Icon = item.icon ?? Cuboid
  const label = item.name?.trim() || item.id
  return {
    id: item.id,
    title: label,
    description: item.description,
    icon: <Icon strokeWidth={2.25} />,
  }
}

const SkillCommandList = React.forwardRef<
  BrowserShellSuggestionMenuRef,
  Pick<SuggestionProps<CommandSuggestionItem>, 'items' | 'command'>
>(function SkillCommandList(props, ref) {
  return (
    <BrowserShellSuggestionMenu
      ref={ref}
      items={props.items}
      command={props.command}
      heading="Skills"
      emptyLabel="No skills found"
      getRow={skillSuggestionMenuRow}
    />
  )
})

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
      let listRef: BrowserShellSuggestionMenuRef | null = null

      const setListRef = (nextRef: BrowserShellSuggestionMenuRef | null) => {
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
        if (component.element) scheduleBrowserShellSuggestionMenuPosition(props, component.element)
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

export const slashCommandSuggestion = createSkillSlashCommandSuggestion(loadBrowserShellSkillItems)
