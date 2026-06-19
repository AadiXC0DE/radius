export type SuggestionProps<TItem> = {
  editor: import('@tiptap/react').Editor
  range: { from: number; to: number }
  clientRect?: (() => DOMRect | null) | null
  items: TItem[]
  command: (item: TItem) => void
}
