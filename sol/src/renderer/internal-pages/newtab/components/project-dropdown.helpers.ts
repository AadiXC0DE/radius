import type { NewtabRecentProject } from '@shared/internal-pages/newtab-commands'

export type DropdownPosition = {
  left: number
  top: number
}

export type ProjectDetailCardPosition = {
  left: number
  top: number
  side: 'left' | 'right'
}

export function projectBranchLabel(project: NewtabRecentProject): string {
  if (project.branch === null) return 'Detached HEAD'
  return project.branch || 'Branch unavailable'
}

export function projectDetailCardPosition(options: {
  rowTop: number
  dropdownLeft: number
  dropdownWidth: number
  cardWidth: number
  cardHeight: number
  gap: number
  viewportWidth: number
  viewportHeight: number
  viewportPadding: number
}): ProjectDetailCardPosition {
  const preferredRight = options.dropdownLeft + options.dropdownWidth + options.gap
  const fitsRight = preferredRight + options.cardWidth <= options.viewportWidth - options.viewportPadding
  const side = fitsRight ? 'right' : 'left'
  const left = side === 'right'
    ? preferredRight
    : Math.max(options.viewportPadding, options.dropdownLeft - options.cardWidth - options.gap)
  const preferredTop = options.rowTop - 8
  const maxTop = options.viewportHeight - options.cardHeight - options.viewportPadding
  return {
    left,
    top: Math.max(options.viewportPadding, Math.min(preferredTop, maxTop)),
    side,
  }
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

export function isProjectDropdownInternalTarget(
  target: EventTarget | null,
  trigger: HTMLElement | null,
  dropdown: HTMLElement | null,
): boolean {
  if (!target || typeof (target as Node).nodeType !== 'number') return false
  const node = target as Node
  return Boolean(trigger?.contains(node) || dropdown?.contains(node))
}

export function dropdownPositionFromTrigger(
  trigger: HTMLElement,
  options: {
    width: number
    height?: number
    verticalGap: number
    viewportPadding: number
    viewportWidth: number
    viewportHeight?: number
  },
): DropdownPosition {
  const rect = trigger.getBoundingClientRect()
  const maxLeft = options.viewportWidth - options.width - options.viewportPadding
  const preferredTop = rect.bottom + options.verticalGap
  const maxTop = options.viewportHeight && options.height
    ? options.viewportHeight - Math.min(options.height, options.viewportHeight - (options.viewportPadding * 2)) - options.viewportPadding
    : preferredTop
  return {
    left: Math.max(options.viewportPadding, Math.min(rect.left, maxLeft)),
    top: Math.max(options.viewportPadding, Math.min(preferredTop, maxTop)),
  }
}
