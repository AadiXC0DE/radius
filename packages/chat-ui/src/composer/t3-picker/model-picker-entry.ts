import type { ChatInputModelGroup, ChatInputModelOption, ChatInputModelSelection } from '../composerTypes'

/** One selectable model row: a catalog option resolved against its group. */
export type ModelPickerEntry = {
  key: string
  favoriteKeys: string[]
  option: ChatInputModelOption
  group: ChatInputModelGroup
  selected: boolean
  isDefault: boolean
}

export function modelPickerEntryKey(group: ChatInputModelGroup, option: ChatInputModelOption): string {
  return JSON.stringify([group.id, option.id, option.credentialSource])
}

export function modelPickerSelectionFor(entry: ModelPickerEntry): ChatInputModelSelection {
  return { model: entry.option.id, provider: entry.option.provider ?? entry.group.id,
    groupId: entry.group.id, credentialSource: entry.option.credentialSource }
}
