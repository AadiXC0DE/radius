/**
 * Playwright-style key names accepted by browser_keypress, tab.cua.keypress and
 * locator.press. Agents write `press('Space')`, `keypress('Period')`,
 * `'Digit1'`, `'KeyA'` the way Playwright documents them; production traces
 * show those calls failing with "does not support key Space". Everything here
 * normalizes to either a known special key or one printable character.
 */
const SPECIAL_KEYS: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  insert: 'Insert',
  capslock: 'CapsLock',
  shift: 'Shift',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`f${index + 1}`, `F${index + 1}`])),
}

const PRINTABLE_KEY_NAMES: Record<string, string> = {
  space: ' ',
  spacebar: ' ',
  period: '.',
  comma: ',',
  minus: '-',
  equal: '=',
  slash: '/',
  backslash: '\\',
  quote: "'",
  semicolon: ';',
  bracketleft: '[',
  bracketright: ']',
  backquote: '`',
}

/** Returns the normalized key, or null when the name is not supported. */
export function normalizeKeyName(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 1 && trimmed >= ' ' && trimmed <= '~') return trimmed
  const lower = trimmed.toLowerCase()
  if (SPECIAL_KEYS[lower]) return SPECIAL_KEYS[lower]
  if (PRINTABLE_KEY_NAMES[lower]) return PRINTABLE_KEY_NAMES[lower]
  const digit = /^digit([0-9])$/.exec(lower)
  if (digit) return digit[1]
  const letter = /^key([a-z])$/.exec(lower)
  if (letter) return letter[1]
  return null
}
