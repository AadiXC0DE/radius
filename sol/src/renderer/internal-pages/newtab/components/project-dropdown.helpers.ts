import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'

export type DropdownPosition = {
  left: number
  top: number
}

export function filterRecentProjects(
  projects: ReadonlyArray<NewtabRecentProject>,
  rawQuery: string,
): NewtabRecentProject[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return projects.slice()
  return projects.filter((project) =>
    project.name.toLowerCase().includes(query)
    || project.path.toLowerCase().includes(query),
  )
}

export function nextHighlightedIndex(
  currentIndex: number,
  direction: 'next' | 'previous',
  itemCount: number,
): number {
  if (itemCount === 0) return currentIndex
  if (direction === 'next') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % itemCount
  }
  return currentIndex < 0 ? itemCount - 1 : (currentIndex - 1 + itemCount) % itemCount
}

export function dropdownPositionFromTrigger(
  trigger: HTMLElement,
  options: {
    width: number
    verticalGap: number
    viewportPadding: number
    viewportWidth: number
  },
): DropdownPosition {
  const rect = trigger.getBoundingClientRect()
  const maxLeft = options.viewportWidth - options.width - options.viewportPadding
  return {
    left: Math.max(options.viewportPadding, Math.min(rect.left, maxLeft)),
    top: rect.bottom + options.verticalGap,
  }
}
