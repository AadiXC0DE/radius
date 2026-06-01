type MutableRef<T> = {
  current: T
}

export function handleHorizontalGroupPointerMove(
  event: PointerEvent,
  sourceHoverActiveRef: MutableRef<boolean>,
  flow: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void,
) {
  flow(event, sourceHoverActiveRef)
}

export function handleHorizontalGroupPointerEnd(
  event: PointerEvent,
  sourceHoverActiveRef: MutableRef<boolean>,
  flow: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void,
) {
  flow(event, sourceHoverActiveRef)
}
