import type { PluginKey } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/react'

type SuggestionPluginState = {
  active?: boolean
  range?: { from: number; to: number } | null
  query?: string | null
}

export type SuggestionProps<TItem> = {
  editor: Editor
  range: { from: number; to: number }
  query?: string | null
  text?: string | null
  clientRect?: (() => DOMRect | null) | null
  items: TItem[]
  command: (item: TItem) => void
}

export function getSuggestionPluginState<TItem>(
  props: Pick<SuggestionProps<TItem>, 'editor'>,
  pluginKey: PluginKey,
): SuggestionPluginState | null {
  try {
    return pluginKey.getState(props.editor.state) as SuggestionPluginState | null
  } catch {
    return null
  }
}

export function isCurrentSuggestionState<TItem>(
  props: Pick<SuggestionProps<TItem>, 'query' | 'range'>,
  state: SuggestionPluginState | null,
): boolean {
  return (
    state?.active === true &&
    state.range?.from === props.range.from &&
    state.range.to === props.range.to &&
    (state.query ?? null) === (props.query ?? null)
  )
}
