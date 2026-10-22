type BrowserPageReviewRect = { x: number; y: number; width: number; height: number }

/**
 * Where the elements a locator resolved to sat when it was used, as measured by
 * the in-page helper (`describeReviewTargets`). Reviewer context only.
 */
export type BrowserPageLocatorReadReview = {
  viewport?: { width: number; height: number; scrollX?: number; scrollY?: number; documentWidth?: number; documentHeight?: number }
  read: {
    total: number
    counted: number
    counts: Partial<Record<'visible' | 'covered' | 'offscreen' | 'hidden', number>>
    matches: Array<{ text?: string; path?: string; rect: BrowserPageReviewRect | null; visibility: 'visible' | 'covered' | 'offscreen' | 'hidden' }>
  }
}

export type BrowserPageLocatorHooks = {
  /**
   * The top-level viewport point an action is about to act on (its pointer
   * input, or the element a keyboard action targets).
   */
  onPoint?: (point: BrowserPagePoint) => void
  /** Where the resolved elements sat, for operations that are not pointer actions. */
  onRead?: (review: BrowserPageLocatorReadReview) => void
}

export type BrowserPagePoint = {
  x: number
  y: number
}

export type BrowserPageBox = BrowserPagePoint & {
  width: number
  height: number
}

export type BrowserPageViewport = {
  width: number
  height: number
  deviceScaleFactor: number
  scrollX: number
  scrollY: number
}

export type BrowserPageInspectOptions = {
  includeText: boolean
  maxTextChars: number
}

export type BrowserPageScreenshotOptions = {
  format?: 'png' | 'jpeg'
  quality?: number
  clip?: BrowserPageBox & { scale?: number }
  captureBeyondViewport?: boolean
  fromSurface?: boolean
}

export type BrowserPageScreenshotResult = {
  data: string
}

export type BrowserPageLocatorKind = 'css' | 'text' | 'role' | 'label' | 'placeholder' | 'testid' | 'alttext' | 'title' | 'ref'

/** Accessibility-tree snapshot returned by the in-page helper (`axSnapshot`). */
export type BrowserPageAxSnapshot = {
  text: string
  truncated: boolean
  nodeCount: number
  refCount: number
  lineCount: number
  maxChars: number
  /** 'diff' when only changes since the previous snapshot of the same root are returned. */
  mode: 'full' | 'diff'
  /** Changed line count for diff mode; null for a full tree. */
  changed: number | null
  /** True when the walk stopped at its wall-clock budget and the tree is partial. */
  budgetExceeded: boolean
  /** Wall-clock time the in-page walk took. */
  elapsedMs: number
  /** True when the walk emitted no element lines (document mid-replacement / nothing visible); text carries the marker. */
  empty?: boolean
}

export type BrowserPageLocatorDescriptor = {
  /** Internal snapshot guards: never rebind a widget choice after replacement. */
  documentToken?: string
  expectedText?: string
  kind: BrowserPageLocatorKind
  value: string
  valuePattern?: string
  exact?: boolean
  name?: string
  namePattern?: string
  hasText?: string
  index?: number
  frameSelectors?: string[]
  base?: BrowserPageLocatorDescriptor
  // Role-state filters (Playwright getByRole options). Only applied to kind: 'role'.
  checked?: boolean
  pressed?: boolean
  expanded?: boolean
  selected?: boolean
  disabled?: boolean
  level?: number
  // Post-match filters (any kind).
  visible?: boolean
  has?: BrowserPageLocatorDescriptor
  /** getByRole only: also match elements hidden for ARIA (Playwright's includeHidden). */
  includeHidden?: boolean
}

export type BrowserPageMouseButton = 'left' | 'middle' | 'right' | 'none'

export type BrowserPageInputModifiers = Array<'alt' | 'control' | 'meta' | 'shift'>

export type BrowserPageClickInput = BrowserPagePoint & {
  button?: BrowserPageMouseButton
  clickCount?: number
  modifiers?: BrowserPageInputModifiers
}

export type BrowserPageDragInput = {
  path: BrowserPagePoint[]
  button?: BrowserPageMouseButton
  modifiers?: BrowserPageInputModifiers
}

export type BrowserPageKeypressInput = {
  key: string
  modifiers?: BrowserPageInputModifiers
}

export type BrowserPageScrollInput = {
  x?: number
  y?: number
  deltaX: number
  deltaY: number
}

/**
 * Wire-shape produced by the in-page helper for visible controls. The same
 * shape is consumed by `BrowserHarnessControl` in the operations layer; both
 * sides import this type rather than redefining it.
 */
export type BrowserHelperRect = {
  x: number
  y: number
  width: number
  height: number
}

export type BrowserHelperControl = {
  node_id: string
  /** Short accessibility-tree handle (`eN`) usable with tab.ax.* and { kind: 'ref' } locators. */
  ref?: string
  role: string
  tag: string
  name: string
  text: string
  label: string
  rect: BrowserHelperRect
  type?: string
  href?: string
  disabled?: boolean
  expanded?: boolean | null
  selected?: boolean | null
  checked?: boolean | null
  pressed?: boolean | null
  required?: boolean
  valueSummary?: Record<string, unknown>
  controls?: string
  haspopup?: string
  options?: Array<Record<string, unknown>>
}

export type BrowserHelperHeading = {
  node_id: string
  role: string
  level: number | null
  text: string
  rect: BrowserHelperRect
}

export type BrowserHelperSurface = {
  node_id: string
  role: string
  tag: string
  name: string
  text: string
  rect: BrowserHelperRect
  expanded: boolean | null
}

export type BrowserHelperObservation = {
  url: string
  title: string
  viewport: BrowserPageViewport | null
  text: string
  activeElement: Record<string, unknown> | null
  focusedElement: Record<string, unknown> | null
  headings: BrowserHelperHeading[]
  controls: BrowserHelperControl[]
  links: Array<Record<string, unknown>>
  buttons: Array<Record<string, unknown>>
  inputs: Array<Record<string, unknown>>
  selects: Array<Record<string, unknown>>
  dialogs: BrowserHelperSurface[]
  popovers: BrowserHelperSurface[]
  toasts: BrowserHelperSurface[]
}

export type BrowserHelperInspectControl = {
  tag: string
  type: string
  id: string
  name: string
  label: string
  placeholder: string
  ariaLabel: string
  required: boolean
  disabled: boolean
  selector: string
  options?: string[]
}

export type BrowserHelperInspectButton = {
  tag: string
  type: string
  text: string
  id: string
  name: string
  disabled: boolean
  inForm: boolean
  selector: string
}

export type BrowserHelperInspectForm = {
  id: string
  name: string
  method: string
  action: string
  controls: Array<BrowserHelperInspectControl | null>
}

export type BrowserHelperInspectPage = {
  url: string
  title: string
  viewport: BrowserPageViewport
  headings: Array<{ level: number; text: string }>
  links: Array<{ text: string; href: string }>
  forms: BrowserHelperInspectForm[]
  buttons: BrowserHelperInspectButton[]
  statusText: string
  textExcerpt?: string
}
