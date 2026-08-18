import * as React from 'react'
import { ReactRenderer } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'
import { ChevronsDownUp, Cuboid, SquareSlash, type LucideIcon } from 'lucide-react'

import type { CommandSuggestionItem } from '@inspector/chat-ui/composer'
import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'
import {
  composerVisibleSlashCommands,
  slashCommandInvokeMode,
  slashCommandSendText,
  type AgentHarnessSlashCommand,
} from '@shared/agent-runtime/harness-slash-commands'
import { runtimeCatalogForProvider } from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'

import { SUPPORTED_SLASH_COMMAND_AFFORDANCES } from './browser-shell-slash-command-affordances'

import { buildSkillMentionContent } from './browser-shell-skill-command'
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

/**
 * ProseMirror plugin key for the `/` skill suggestion. Exposed so chat
 * surfaces (chat-surface, newtab) can ask the suggestion plugin "are
 * you active right now?" from their `isSendBlocked` / Enter-handling
 * hooks. Without this, the Enter key path through `ChatInput` would
 * intercept Enter before the suggestion plugin's `handleKeyDown` ever
 * runs, submitting just `/` instead of inserting the highlighted skill.
 */
export const browserShellSkillSuggestionPluginKey = new PluginKey('browserShellSkillSuggestion')

type BrowserShellSkillSuggestionEditor = {
  state?: Parameters<typeof browserShellSkillSuggestionPluginKey.getState>[0]
}

type BrowserShellSkillSuggestionItemsSnapshot = {
  query: string
  itemCount: number
}

const skillSuggestionItemsByEditor = new WeakMap<object, BrowserShellSkillSuggestionItemsSnapshot>()

function normalizeSkillSuggestionQuery(query: string | null | undefined): string {
  return query ?? ''
}

/**
 * Rows Enter can actually select. Disabled provider commands (streaming) must
 * not block Enter, or a `/`-prefixed queued message could never be submitted.
 */
function countSelectableSuggestionItems(items: readonly CommandSuggestionItem[]): number {
  return items.filter((item) => !(item as { disabled?: boolean }).disabled).length
}

function recordSkillSuggestionItems(
  editor: object | null | undefined,
  query: string | null | undefined,
  itemCount: number,
): void {
  if (!editor) return
  skillSuggestionItemsByEditor.set(editor, {
    query: normalizeSkillSuggestionQuery(query),
    itemCount,
  })
}

type SkillSuggestionPluginState = {
  active?: boolean
  query?: string | null
}

/**
 * Read the `/` suggestion plugin state without throwing. ProseMirror
 * `getState` can fail if the editor's plugin state is in a transitional or
 * partially torn-down shape (e.g. during unmount). Mirrors the guard in
 * `getSuggestionPluginState` so callers like `isSendBlocked` never surface an
 * exception that would silently block sending.
 */
function readSkillSuggestionPluginState(
  editor: BrowserShellSkillSuggestionEditor | null | undefined,
): SkillSuggestionPluginState | null {
  const state = editor?.state
  if (!state) return null
  try {
    return (browserShellSkillSuggestionPluginKey.getState(state) as SkillSuggestionPluginState | null) ?? null
  } catch {
    return null
  }
}

export function isBrowserShellSkillSuggestionSendBlocked(editor: unknown): boolean {
  if (!editor || typeof editor !== 'object') return false
  const state = readSkillSuggestionPluginState(editor as BrowserShellSkillSuggestionEditor)
  if (state?.active !== true) return false

  const itemsSnapshot = skillSuggestionItemsByEditor.get(editor)
  if (itemsSnapshot?.query === normalizeSkillSuggestionQuery(state.query)) {
    return itemsSnapshot.itemCount > 0
  }

  // While the async item load is still in flight, preserve the existing
  // behavior: Enter should wait for the suggestion plugin rather than submit
  // a stray `/` before the user has seen whether selectable skills exist.
  return true
}

function skillSuggestionMenuRow(item: CommandSuggestionItem): BrowserShellSuggestionMenuRow {
  const commandItem = item as BrowserShellSlashCommandItem
  const Icon = item.icon ?? Cuboid
  const label = item.name?.trim() || item.id
  return {
    id: item.id,
    title: label,
    description: item.description,
    icon: <Icon strokeWidth={2.25} />,
    // Provider commands sit in their own "Commands" section above Skills.
    ...(commandItem.sendText ? { heading: 'Commands' } : {}),
    ...(commandItem.disabled ? { disabled: true } : {}),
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

/**
 * A `/` menu row for a harness-declared slash command (as opposed to a skill
 * mention). Harness slash commands (e.g. Claude Code's `/compact`) are plain
 * message text on the wire — the harness CLI recognizes them, not Radius.
 * `invoke: 'immediate'` dispatches `sendText` as its own turn on select (via
 * the surface's `onRunSlashCommand`); `'composed'` inserts `sendText ` so the
 * user appends arguments. `disabled` grays the row while a turn is streaming.
 */
type BrowserShellSlashCommandItem = CommandSuggestionItem & {
  sendText?: string
  invoke?: 'immediate' | 'composed'
  disabled?: boolean
}

export type GetSlashCommandProvider = () => string | null | undefined

export type BrowserShellSlashCommandOptions = {
  /** Runtime provider, read at `/` menu open time (model-id-wins). */
  getProvider: GetSlashCommandProvider
  /** Provider commands can't run mid-turn: gray them out while streaming. */
  getIsStreaming?: () => boolean
  /** Immediately dispatch a provider command (e.g. send `/compact`) as a turn. */
  onRunSlashCommand?: (text: string) => void
}

/**
 * Renderer-side icon picks for well-known harness commands. Icons are a
 * presentation concern, so they live here rather than on the shared
 * `AgentHarnessSlashCommand` contract.
 */
const HARNESS_COMMAND_ICONS: Record<string, LucideIcon> = {
  compact: ChevronsDownUp,
}

function harnessCommandSuggestionItem(command: AgentHarnessSlashCommand): BrowserShellSlashCommandItem {
  const sendText = slashCommandSendText(command)
  return {
    id: `harness-command:${command.name}`,
    name: command.argumentHint ? `${sendText} ${command.argumentHint}` : sendText,
    description: command.description,
    icon: HARNESS_COMMAND_ICONS[command.name] ?? SquareSlash,
    sendText,
    invoke: slashCommandInvokeMode(command),
  }
}

/**
 * The active provider's harness-declared slash commands, read from its
 * runtime catalog (`runtimeCatalogForProvider`) at menu-open time — so a
 * model-picker switch, a catalog refresh (`models.fetch`), or a newly
 * installed harness changes the list with no composer rewiring. Visibility
 * and radius-ui affordance gating happen in `composerVisibleSlashCommands`.
 */
function providerSlashCommandItems(
  provider: string | null | undefined,
  query: string,
): BrowserShellSlashCommandItem[] {
  const commands = composerVisibleSlashCommands(
    runtimeCatalogForProvider(provider as BrowserShellRuntimeProvider | null | undefined)?.commands,
    SUPPORTED_SLASH_COMMAND_AFFORDANCES,
  )
  if (!commands.length) return []
  const items = commands.map(harnessCommandSuggestionItem)
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return items
  return items.filter((item) =>
    item.id.toLowerCase().includes(trimmed) ||
    item.name?.toLowerCase().includes(trimmed) ||
    item.description?.toLowerCase().includes(trimmed),
  )
}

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

export function createSkillSlashCommandSuggestion(
  loadItems: LoadSkillSuggestionItems,
  commandOptions?: BrowserShellSlashCommandOptions,
) {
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
      props: BrowserShellSlashCommandItem
    }) => {
      if (props.disabled) return
      // Immediate commands dispatch on select: the typed `/query` is removed
      // and the command text is sent as its own turn (no composer round-trip).
      if (props.sendText && props.invoke !== 'composed' && commandOptions?.onRunSlashCommand) {
        const run = commandOptions.onRunSlashCommand
        editor.chain().focus().deleteRange(range).run()
        run(props.sendText)
        return
      }
      // Skills insert a mention node the send path expands. Composed commands
      // (and immediate ones without a dispatcher) insert literal `/name ` text
      // for the user to extend — the harness parses it off the message.
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          props.sendText ? { type: 'text', text: props.sendText } : buildSkillMentionContent(props),
          { type: 'text', text: ' ' },
        ])
        .run()
    },
    items: async ({ editor, query }: { editor?: Editor; query?: string }): Promise<CommandSuggestionItem[]> => {
      const isStreaming = commandOptions?.getIsStreaming?.() === true
      const items: CommandSuggestionItem[] = [
        ...providerSlashCommandItems(commandOptions?.getProvider(), query ?? '')
          .map((command) => (isStreaming ? { ...command, disabled: true } : command)),
        ...await loadItems(query ?? ''),
      ]
      // Guard against out-of-order async resolution: only record this load's
      // result if the editor's current suggestion query still matches the
      // query we loaded for. A stale `/ab` load that resolves after the user
      // backspaced to `/a` would otherwise overwrite `/a`'s snapshot and
      // briefly block Enter. The current query is also recorded via `showMenu`
      // (onUpdate), so the snapshot self-heals on the next render either way.
      const currentState = readSkillSuggestionPluginState(
        editor as BrowserShellSkillSuggestionEditor | null | undefined,
      )
      if (
        currentState?.active === true &&
        normalizeSkillSuggestionQuery(currentState.query) === normalizeSkillSuggestionQuery(query)
      ) {
        recordSkillSuggestionItems(editor, query, countSelectableSuggestionItems(items))
      }
      return items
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
        const suggestionState = getSuggestionPluginState(props, browserShellSkillSuggestionPluginKey)
        if (!isCurrentSuggestionState(props, suggestionState)) {
          if (suggestionState?.active !== true) destroyComponent()
          return
        }
        recordSkillSuggestionItems(props.editor, props.query, countSelectableSuggestionItems(props.items))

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

/** Skills plus the current provider's built-in slash commands (e.g. /compact). */
export function createBrowserShellSlashCommandSuggestion(options: BrowserShellSlashCommandOptions) {
  return createSkillSlashCommandSuggestion(loadBrowserShellSkillItems, options)
}
