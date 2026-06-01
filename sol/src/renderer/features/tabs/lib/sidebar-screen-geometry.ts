import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'

export type SidebarScreenRect = { height: number; width: number; x: number; y: number }

export type SidebarRowLayoutRect = {
  left: number
  top: number
}

export type SidebarPointerCoordinates = {
  clientX: number
  clientY: number
}

function isElementLike(value: unknown): value is HTMLElement {
  return Boolean(value && typeof value === 'object' && 'getBoundingClientRect' in value)
}

export function readSidebarRowLayoutRect(element: HTMLElement): SidebarRowLayoutRect {
  const offsetParent = isElementLike(element.offsetParent) ? element.offsetParent : null
  const parentRect = offsetParent?.getBoundingClientRect()
  let scrollLeft = 0
  let scrollTop = 0
  let current = element.parentElement
  while (current) {
    scrollLeft += current.scrollLeft
    scrollTop += current.scrollTop
    if (current === offsetParent) break
    current = current.parentElement
  }
  return {
    left: (parentRect?.left ?? 0) + element.offsetLeft - scrollLeft,
    top: (parentRect?.top ?? 0) + element.offsetTop - scrollTop,
  }
}

export function getScreenPointFromPointer(
  event: PointerEvent | ReactPointerEvent<HTMLElement> | SidebarPointerCoordinates,
) {
  return {
    x: Math.round(window.screenX + event.clientX),
    y: Math.round(window.screenY + event.clientY),
  }
}

export function getScreenPointFromMouse(event: ReactMouseEvent<HTMLElement>) {
  return {
    x: Math.round(event.screenX),
    y: Math.round(event.screenY),
  }
}

export function getScreenRect(rect: DOMRect) {
  return {
    x: Math.round(window.screenX + rect.left),
    y: Math.round(window.screenY + rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

export function screenRectToClientRect(rect: SidebarScreenRect): SidebarScreenRect {
  return {
    x: Math.round(rect.x - window.screenX),
    y: Math.round(rect.y - window.screenY),
    width: rect.width,
    height: rect.height,
  }
}
