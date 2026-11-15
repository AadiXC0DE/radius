import { claimTab } from './claim-tab.ts'
import {
  clipboardRead,
  clipboardReadText,
  clipboardWrite,
  clipboardWriteText,
} from './clipboard.ts'
import {
  domClick,
  domDoubleClick,
  domScroll,
} from './dom-input.ts'
import { figmaCopySvg } from './figma-copy-svg.ts'
import {
  click,
  copy,
  doubleClick,
  drag,
  keypress,
  move,
  paste,
  scroll,
  typeText,
} from './input-dispatch.ts'
import { navigate } from './navigate.ts'
import { getState, observeBrowser } from './observe.ts'
import { runCode } from './run.ts'
import { buildPromptHint, saveSkill } from './save-skill.ts'
import { screenshot } from './screenshot.ts'
import { activeTarget, tabs } from './tabs.ts'
import { visibleDom } from './visible-dom.ts'
import { wait } from './wait.ts'
import { windowCapture } from './window-capture.ts'

/**
 * Per-operation function bundle that backs the browser harness RPC service.
 * Each entry mirrors the eponymous method on the (now removed)
 * `BrowserHarnessNativeOperations` class; the consumer just calls
 * `browserHarnessOperations.method(context, input)`.
 */
export const browserHarnessOperations = {
  observeBrowser,
  getState,
  navigate,
  screenshot,
  visibleDom,
  windowCapture,
  activeTarget,
  tabs,
  claimTab,
  click,
  doubleClick,
  copy,
  paste,
  move,
  drag,
  typeText,
  keypress,
  scroll,
  clipboardRead,
  clipboardReadText,
  clipboardWrite,
  clipboardWriteText,
  domClick,
  domDoubleClick,
  domScroll,
  wait,
  runCode,
  saveSkill,
  figmaCopySvg,
  buildPromptHint,
} as const

export type BrowserHarnessOperations = typeof browserHarnessOperations
