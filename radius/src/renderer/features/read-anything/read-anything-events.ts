export const TOGGLE_READ_ANYTHING_EVENT = 'browser-shell:toggle-read-anything'

export function requestReadAnythingToggle(): void {
  window.dispatchEvent(new CustomEvent(TOGGLE_READ_ANYTHING_EVENT))
}
