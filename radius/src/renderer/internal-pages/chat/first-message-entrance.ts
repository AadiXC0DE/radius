/** Set the one-shot entrance's travel before paint, in page coordinates. */
export function positionFirstMessageEntrance(frame: HTMLElement, sourceTop: number): void {
  // No distance cap: tall windows should travel all the way from the composer.
  const distance = Math.max(0, sourceTop - frame.getBoundingClientRect().top)
  frame.style.setProperty('--chat-first-message-entrance-offset-y', `${distance}px`)
}
