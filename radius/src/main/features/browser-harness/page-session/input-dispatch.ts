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

export async function dispatchMouseMove(
  sendJson: SendJson,
  point: BrowserPagePoint,
  modifiers?: BrowserPageInputModifiers,
): Promise<void> {
  await sendJson('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: point.x,
    y: point.y,
    button: 'none',
    modifiers: modifierMask(modifiers),
  })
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

export async function dispatchKeypress(sendJson: SendJson, input: BrowserPageKeypressInput): Promise<void> {
  const modifiers = modifierMask(input.modifiers)
  await sendJson('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: input.key,
    code: input.key,
    modifiers,
  })
  await sendJson('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: input.key,
    code: input.key,
    modifiers,
  })
}

export async function insertText(sendJson: SendJson, text: string): Promise<void> {
  await sendJson('Input.insertText', { text })
}
