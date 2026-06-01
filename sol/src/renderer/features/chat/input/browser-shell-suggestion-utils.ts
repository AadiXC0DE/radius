export type SuggestionProps<TItem> = {
  editor: import('@tiptap/react').Editor
  range: { from: number; to: number }
  clientRect?: (() => DOMRect | null) | null
  items: TItem[]
  command: (item: TItem) => void
}

export function positionAbovePopover<TItem>(props: SuggestionProps<TItem>, element: HTMLElement): void {
  const rect = props.clientRect?.()
  if (!rect) return
  element.style.position = 'fixed'
  element.style.left = `${Math.max(8, rect.left)}px`
  element.style.top = `${Math.max(8, rect.top - element.offsetHeight - 8)}px`
  element.style.zIndex = '100000'
}
