type MutableRef<T> = {
  current: T
}

export function handleHorizontalTabPointerMove(
  event: PointerEvent,
  sourceHoverActiveRef: MutableRef<boolean>,
  flow: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void,
) {
  flow(event, sourceHoverActiveRef)
}

export function handleHorizontalTabPointerEnd(
  event: PointerEvent,
  sourceHoverActiveRef: MutableRef<boolean>,
  flow: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void,
) {
  flow(event, sourceHoverActiveRef)
}
