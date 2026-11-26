import type { CdpResult } from './cdp-utils.ts'
import type {
  BrowserPageClickInput,
  BrowserPageDragInput,
  BrowserPageInputModifiers,
  BrowserPageKeypressInput,
  BrowserPageMouseButton,
  BrowserPagePoint,
  BrowserPageScrollInput,
  BrowserPageViewport,
} from './types.ts'

type SendJson = (method: string, params?: Record<string, unknown>) => Promise<CdpResult>
type GetViewport = () => Promise<BrowserPageViewport>

function mouseButtonForCdp(button: BrowserPageMouseButton | undefined): BrowserPageMouseButton {
  return button || 'left'
}

function modifierMask(modifiers: BrowserPageInputModifiers | undefined): number {
  let mask = 0
  for (const modifier of modifiers || []) {
    if (modifier === 'alt') mask |= 1
    if (modifier === 'control') mask |= 2
    if (modifier === 'meta') mask |= 4
    if (modifier === 'shift') mask |= 8
  }
  return mask
}

export async function dispatchMouseClick(sendJson: SendJson, input: BrowserPageClickInput): Promise<void> {
  const button = mouseButtonForCdp(input.button)
  const clickCount = Math.max(1, Number(input.clickCount) || 1)
  const modifiers = modifierMask(input.modifiers)
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: input.x,
    y: input.y,
    button: 'none',
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: input.x,
    y: input.y,
    button,
    clickCount,
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: input.x,
    y: input.y,
    button,
    clickCount,
    modifiers,
  })
}

export async function dispatchDoubleClick(sendJson: SendJson, input: BrowserPageClickInput): Promise<void> {
  const button = mouseButtonForCdp(input.button)
  const modifiers = modifierMask(input.modifiers)
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: input.x,
    y: input.y,
    button: 'none',
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: input.x,
    y: input.y,
    button,
    clickCount: 1,
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: input.x,
    y: input.y,
    button,
    clickCount: 1,
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: input.x,
    y: input.y,
    button,
    clickCount: 2,
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: input.x,
    y: input.y,
    button,
    clickCount: 2,
    modifiers,
  })
}

export type MouseButtonEventInput = BrowserPagePoint & {
  type: 'mousePressed' | 'mouseReleased'
  button?: BrowserPageMouseButton
  clickCount?: number
  modifiers?: BrowserPageInputModifiers
}

/** One half of a click, for drags the agent drives itself (mouse.down / mouse.up). */
export async function dispatchMouseButton(sendJson: SendJson, input: MouseButtonEventInput): Promise<void> {
  await sendJson('Input.dispatchMouseEvent', {
    type: input.type,
    x: input.x,
    y: input.y,
    button: mouseButtonForCdp(input.button),
    clickCount: Math.max(1, Number(input.clickCount) || 1),
    modifiers: modifierMask(input.modifiers),
  })
}

export async function dispatchMouseMove(
  sendJson: SendJson,
  point: BrowserPagePoint,
  modifiers?: BrowserPageInputModifiers,
  /** A button held down across this move (a drag driven by mouse.down/move/up). */
  pressedButton?: BrowserPageMouseButton,
): Promise<void> {
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: point.x,
    y: point.y,
    button: pressedButton ? mouseButtonForCdp(pressedButton) : 'none',
    ...(pressedButton ? { buttons: mouseButtonsMask(pressedButton) } : {}),
    modifiers: modifierMask(modifiers),
  })
}

/** CDP `buttons` bitmask for a held button (1 left, 2 right, 4 middle). */
function mouseButtonsMask(button: BrowserPageMouseButton): number {
  const name = mouseButtonForCdp(button)
  return name === 'right' ? 2 : name === 'middle' ? 4 : 1
}

export async function dispatchDrag(sendJson: SendJson, input: BrowserPageDragInput): Promise<void> {
  const [first, ...rest] = input.path
  if (!first) throw new Error('dispatchDrag requires at least one point.')
  const button = mouseButtonForCdp(input.button)
  const modifiers = modifierMask(input.modifiers)
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: first.x,
    y: first.y,
    button: 'none',
    modifiers,
  })
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: first.x,
    y: first.y,
    button,
    clickCount: 1,
    modifiers,
  })
  for (const point of rest) {
    await sendJson('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: point.x,
      y: point.y,
      button,
      modifiers,
    })
  }
  const last = input.path[input.path.length - 1]
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: last.x,
    y: last.y,
    button,
    clickCount: 1,
    modifiers,
  })
}

export async function dispatchWheel(
  sendJson: SendJson,
  getViewport: GetViewport,
  input: BrowserPageScrollInput,
): Promise<{ x: number; y: number; deltaX: number; deltaY: number }> {
  const viewport = input.x === undefined || input.y === undefined
    ? await getViewport()
    : { width: 0, height: 0 }
  const x = input.x ?? Math.max(0, Math.floor(viewport.width / 2))
  const y = input.y ?? Math.max(0, Math.floor(viewport.height / 2))
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x,
    y,
    deltaX: input.deltaX,
    deltaY: input.deltaY,
  })
  return { x, y, deltaX: input.deltaX, deltaY: input.deltaY }
}

// Special keys with their DOM `code` and Windows virtual key code. Without a
// virtual key code Chromium does not run default actions for the key (Enter
// does not submit a form, Tab does not move focus); without `text` a printable
// key never inserts its character. Production traces show both: agents press
// Space/Enter and nothing happens on the page.
const SPECIAL_KEY_DEFINITIONS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Insert: { code: 'Insert', keyCode: 45 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 },
  PageDown: { code: 'PageDown', keyCode: 34 },
  CapsLock: { code: 'CapsLock', keyCode: 20 },
  Shift: { code: 'ShiftLeft', keyCode: 16 },
  Control: { code: 'ControlLeft', keyCode: 17 },
  Alt: { code: 'AltLeft', keyCode: 18 },
  Meta: { code: 'MetaLeft', keyCode: 91 },
  ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, { code: `F${index + 1}`, keyCode: 112 + index }])),
}

// Printable characters that live on a shifted key of the US layout, mapped to
// the unshifted key's `code` and virtual key code.
const SHIFTED_PRINTABLE: Record<string, string> = {
  '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
  '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
}
const PUNCTUATION_CODES: Record<string, { code: string; keyCode: number }> = {
  ' ': { code: 'Space', keyCode: 32 },
  '-': { code: 'Minus', keyCode: 189 },
  '=': { code: 'Equal', keyCode: 187 },
  '[': { code: 'BracketLeft', keyCode: 219 },
  ']': { code: 'BracketRight', keyCode: 221 },
  '\\': { code: 'Backslash', keyCode: 220 },
  ';': { code: 'Semicolon', keyCode: 186 },
  "'": { code: 'Quote', keyCode: 222 },
  ',': { code: 'Comma', keyCode: 188 },
  '.': { code: 'Period', keyCode: 190 },
  '/': { code: 'Slash', keyCode: 191 },
  '`': { code: 'Backquote', keyCode: 192 },
}

export type KeyDefinition = { key: string; code: string; keyCode: number; text?: string }

/** Resolve a normalized key name to the CDP key event fields Chromium needs. */
export function keyDefinition(key: string): KeyDefinition {
  const special = SPECIAL_KEY_DEFINITIONS[key]
  if (special) return { key, ...special }
  if (key.length === 1) {
    const base = SHIFTED_PRINTABLE[key] ?? key
    if (/^[a-z]$/i.test(base)) return { key, code: `Key${base.toUpperCase()}`, keyCode: base.toUpperCase().charCodeAt(0), text: key }
    if (/^[0-9]$/.test(base)) return { key, code: `Digit${base}`, keyCode: base.charCodeAt(0), text: key }
    const punctuation = PUNCTUATION_CODES[base]
    if (punctuation) return { key, ...punctuation, text: key }
    return { key, code: '', keyCode: 0, text: key }
  }
  return { key, code: key, keyCode: 0 }
}

// Editing shortcuts are resolved by the platform key-equivalent layer, which a
// CDP key event bypasses: Meta+A dispatched through Input.dispatchKeyEvent
// reaches the page as a key event but never selects all (live: fill() appended
// "hello" instead of replacing). Chromium exposes the editor commands directly
// on the event (`commands`), which is how Playwright makes Mac shortcuts work.
const EDITING_COMMANDS: Record<string, string[]> = {
  a: ['selectAll'],
  c: ['copy'],
  v: ['paste'],
  x: ['cut'],
  z: ['undo'],
  'shift+z': ['redo'],
}

// macOS text navigation is AppKit key bindings (StandardKeyBinding.dict), not
// page behavior, so a CDP Cmd+ArrowLeft reaches the page but never moves the
// caret unless the event names the command. Keyed by modifiers + DOM key.
const MAC_NAVIGATION_COMMANDS: Record<string, string[]> = {
  'meta+ArrowLeft': ['moveToBeginningOfLine'],
  'meta+ArrowRight': ['moveToEndOfLine'],
  'meta+ArrowUp': ['moveToBeginningOfDocument'],
  'meta+ArrowDown': ['moveToEndOfDocument'],
  'meta+shift+ArrowLeft': ['moveToBeginningOfLineAndModifySelection'],
  'meta+shift+ArrowRight': ['moveToEndOfLineAndModifySelection'],
  'meta+shift+ArrowUp': ['moveToBeginningOfDocumentAndModifySelection'],
  'meta+shift+ArrowDown': ['moveToEndOfDocumentAndModifySelection'],
  'alt+ArrowLeft': ['moveWordLeft'],
  'alt+ArrowRight': ['moveWordRight'],
  'alt+ArrowUp': ['moveToBeginningOfParagraph'],
  'alt+ArrowDown': ['moveToEndOfParagraph'],
  'alt+shift+ArrowLeft': ['moveWordLeftAndModifySelection'],
  'alt+shift+ArrowRight': ['moveWordRightAndModifySelection'],
  'alt+shift+ArrowUp': ['moveParagraphBackwardAndModifySelection'],
  'alt+shift+ArrowDown': ['moveParagraphForwardAndModifySelection'],
  'meta+Backspace': ['deleteToBeginningOfLine'],
  'alt+Backspace': ['deleteWordBackward'],
  'alt+Delete': ['deleteWordForward'],
}

function modifierPrefix(modifiers: number): string {
  return [
    (modifiers & 2) !== 0 ? 'ctrl+' : '',
    (modifiers & 1) !== 0 ? 'alt+' : '',
    (modifiers & 4) !== 0 ? 'meta+' : '',
    (modifiers & 8) !== 0 ? 'shift+' : '',
  ].join('')
}

export function editingCommandsFor(key: string, modifiers: number, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'darwin') {
    const navigation = MAC_NAVIGATION_COMMANDS[`${modifierPrefix(modifiers)}${key}`]
    if (navigation) return navigation
  }
  const primary = platform === 'darwin' ? (modifiers & 4) !== 0 : (modifiers & 2) !== 0
  if (!primary || (modifiers & 1) !== 0) return []
  const lower = key.toLowerCase()
  if ((modifiers & 8) !== 0) return EDITING_COMMANDS[`shift+${lower}`] ?? []
  return EDITING_COMMANDS[lower] ?? []
}

// No `nativeVirtualKeyCode`: when CDP gets one it builds an NSEvent and hands
// a key the page leaves unhandled to the browser, where Electron runs it
// through the main menu. A Cmd+<key> without `text` has empty characters and
// matches the first item with no key equivalent, About, so agent shortcuts
// such as Cmd+Enter or Cmd+K on a background tab opened the About panel while
// Radius was frontmost (even when the page acted on the key). Without it CDP
// marks the event skip_if_unhandled and it stays in the page; editing
// shortcuts still work through `commands`.
export async function dispatchKeypress(sendJson: SendJson, input: BrowserPageKeypressInput): Promise<void> {
  const modifiers = modifierMask(input.modifiers)
  const definition = keyDefinition(input.key)
  // With Control/Meta held the key is a shortcut, not text input (Meta+A must
  // select all, not type "a") — Playwright omits `text` the same way.
  const shortcut = (modifiers & 2) !== 0 || (modifiers & 4) !== 0
  const text = shortcut ? undefined : definition.text
  const commands = editingCommandsFor(definition.key, modifiers)
  await sendJson('Input.dispatchKeyEvent', {
    type: text ? 'keyDown' : 'rawKeyDown',
    key: definition.key,
    code: definition.code,
    windowsVirtualKeyCode: definition.keyCode,
    modifiers,
    ...(text ? { text, unmodifiedText: text } : {}),
    ...(commands.length > 0 ? { commands } : {}),
  })
  await sendJson('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: definition.key,
    code: definition.code,
    windowsVirtualKeyCode: definition.keyCode,
    modifiers,
  })
}

export async function insertText(sendJson: SendJson, text: string): Promise<void> {
  await sendJson('Input.insertText', { text })
}
