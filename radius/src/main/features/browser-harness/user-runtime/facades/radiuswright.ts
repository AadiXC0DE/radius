import type { Rectangle, WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_VISIBLE_DOM_LIMIT } from '../constants.ts'
import {
  createBrowserRunFrameLocator,
  createBrowserRunLocator,
  runLocatorAction,
  snapshotBrowserRunLocator,
} from '../locators/builder.ts'
import {
  browserRunLocatorDescriptorFromTarget,
  normalizeLocatorName,
  normalizeLocatorNamePattern,
  normalizeLocatorValue,
  parseBrowserRunLocatorSelector,
  serializeBrowserRunTextMatcher,
  type BrowserRunLocatorOptions,
} from '../locators/descriptors.ts'
import { sendDragToWebContents, type BrowserRunCursorMove } from '../native-input.ts'
import { CONSENT_ROLE_NAMES, CONSENT_SELECTORS } from './consent-targets.ts'
import { createWidgetsFacade } from './widgets.ts'
import {
  descriptorTargetSummary,
  type BrowserRunActionTraceRecorder,
  type BrowserRunReviewRecorder,
} from '../action-trace.ts'

type BrowserRunDragAndDropStrategy = 'auto' | 'native' | 'synthetic'

/**
 * Result lists stay plain arrays (index, length, map…) but also answer the
 * Playwright locator verbs agents keep calling on them. Mind2Web traces show
 * `links.count()` / `found.all()` / `links.first()` on `findLinks` results
 * failing with "is not a function" in ~1 of 5 tasks; making the array answer
 * those calls costs nothing and removes a wasted step each time.
 */
export type LocatorVerbList<T> = T[] & {
  count(): Promise<number>
  all(): Promise<T[]>
  first(): T | undefined
  last(): T | undefined
  nth(index: number): T | undefined
}

/**
 * The same verbs on the *pending* result, so `await findLinks(...).all()` and
 * `await findLinks(...).count()` work without awaiting first — the exact shape
 * production traces used (`findLinks(...).all is not a function`).
 */
export type LazyLocatorVerbList<T> = Promise<LocatorVerbList<T>> & {
  count(): Promise<number>
  all(): Promise<T[]>
  first(): Promise<T | undefined>
  last(): Promise<T | undefined>
  nth(index: number): Promise<T | undefined>
}

export function withLocatorVerbsLazy<T>(pending: Promise<T[]>): LazyLocatorVerbList<T> {
  const resolved = pending.then((items) => withLocatorVerbs(items))
  return Object.assign(resolved, {
    count: async () => (await resolved).length,
    all: async () => [...(await resolved)],
    first: async () => (await resolved)[0],
    last: async () => { const items = await resolved; return items[items.length - 1] },
    nth: async (index: number) => (await resolved)[index],
  })
}
export function withLocatorVerbs<T>(items: T[]): LocatorVerbList<T> {
  return Object.assign(items, {
    count: async () => items.length,
    all: async () => items,
    first: () => items[0],
    last: () => items[items.length - 1],
    nth: (index: number) => items[index],
  })
}

export type RadiuswrightFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  getObservation: () => Promise<Record<string, unknown>>
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  captureTargetDelta: (action: () => unknown | Promise<unknown>) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
  recordReview?: BrowserRunReviewRecorder
}

async function selectModernControlOption(
  wc: WebContents,
  input: { control: unknown; option: unknown },
): Promise<Record<string, unknown>> {
  const controlMatcher = serializeBrowserRunTextMatcher(input.control, 'tab.radiuswright.selectOption control')
  const optionMatcher = serializeBrowserRunTextMatcher(input.option, 'tab.radiuswright.selectOption option')
  return getBrowserPageSession(wc).selectModernControlOption(controlMatcher, optionMatcher)
}

/**
 * Radius-flavoured Playwright facade plus observation helpers, control listing,
 * combobox/listbox selection, popup capture, and the dual-strategy
 * native+synthetic drag-and-drop.
 */
export function createRadiuswrightFacade(options: RadiuswrightFacadeOptions): Record<string, unknown> {
  const { wc } = options
  const trace = { source: 'tab.radiuswright', recordAction: options.recordAction, recordReview: options.recordReview, cursor: options.cursor }
  const locator = (selector: string) => createBrowserRunLocator(wc, parseBrowserRunLocatorSelector(selector), trace)
  const rootLocator = {
    locator,
    frameLocator: (frameSelector: string) => createBrowserRunFrameLocator(wc, [String(frameSelector)], trace),
    getByRole: (role: string, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'role',
      value: role,
      exact: locatorOptions.exact,
      name: normalizeLocatorName(locatorOptions.name),
      namePattern: normalizeLocatorNamePattern(locatorOptions.name),
    }, trace),
    getByText: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'text',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByLabel: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'label',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByPlaceholder: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'placeholder',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByTestId: (testId: string) => createBrowserRunLocator(wc, { kind: 'testid', value: testId }, trace),
  }

  const dragAndDrop = async (input: {
    source?: unknown
    target?: unknown
    strategy?: BrowserRunDragAndDropStrategy
  }) => {
    const sourceDescriptor = browserRunLocatorDescriptorFromTarget(input?.source, 'tab.radiuswright.dragAndDrop source')
    const targetDescriptor = browserRunLocatorDescriptorFromTarget(input?.target, 'tab.radiuswright.dragAndDrop target')
    const strategy: BrowserRunDragAndDropStrategy = input?.strategy === 'native' || input?.strategy === 'synthetic'
      ? input.strategy
      : 'auto'
    let nativeResult: Record<string, unknown> | undefined
    if (strategy === 'native' || strategy === 'auto') {
      const sourceBox = await runLocatorAction(wc, sourceDescriptor, 'boundingBox') as Rectangle | null
      const targetBox = await runLocatorAction(wc, targetDescriptor, 'boundingBox') as Rectangle | null
      if (!sourceBox || !targetBox) {
        if (strategy === 'native') {
          throw new Error('tab.radiuswright.dragAndDrop could not resolve source/target boxes for native drag.')
        }
      } else {
        await sendDragToWebContents(wc, {
          path: [
            { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 },
            { x: targetBox.x + targetBox.width / 2, y: targetBox.y + targetBox.height / 2 },
          ],
          button: 'left',
          modifiers: [],
        }, options.cursor?.move)
        await sleep(120)
        nativeResult = {
          ok: true,
          mode: 'native',
          sourceBox,
          targetBox,
        }
        await options.recordAction?.({
          action: 'DRAG',
          source: 'tab.radiuswright.dragAndDrop',
          ok: true,
          target: `${descriptorTargetSummary(sourceDescriptor)} -> ${descriptorTargetSummary(targetDescriptor)}`,
          mode: 'native',
          pointCount: 2,
        })
      }
      if (strategy === 'native') {
        return {
          ...nativeResult,
          observation: await options.getObservation(),
        }
      }
    }

    const syntheticResult = await runLocatorAction(wc, sourceDescriptor, 'dragAndDrop', {
      targetDescriptor,
    }) as Record<string, unknown>
    await sleep(120)
    await options.recordAction?.({
      action: 'DRAG',
      source: 'tab.radiuswright.dragAndDrop',
      ok: syntheticResult.ok !== false,
      target: `${descriptorTargetSummary(sourceDescriptor)} -> ${descriptorTargetSummary(targetDescriptor)}`,
      mode: nativeResult ? 'native+synthetic-fallback' : 'synthetic',
    })
    return {
      ok: syntheticResult.ok !== false,
      mode: nativeResult ? 'native+synthetic-fallback' : 'synthetic',
      native: nativeResult,
      synthetic: syntheticResult,
      observation: await options.getObservation(),
    }
  }

  // Dismiss a cookie/consent banner if one is present: try known framework
  // controls, then a generic accept-by-role pass. `count()`/`isVisible()` are
  // cheap (no settle), so only a matching control incurs a click.
  const dismissConsent = async (): Promise<Record<string, unknown>> => {
    const tryClick = async (loc: { count: () => Promise<unknown>; first: () => { isVisible: () => Promise<unknown>; click: () => Promise<unknown> } }, matched: string) => {
      const count = Number(await loc.count().catch(() => 0)) || 0
      if (count < 1) return null
      const first = loc.first()
      if (!(await first.isVisible().catch(() => false))) return null
      await first.click()
      await sleep(400)
      return { dismissed: true, matched, page: await getBrowserPageSession(wc).compactObserve().catch(() => undefined) }
    }
    for (const selector of CONSENT_SELECTORS) {
      const result = await tryClick(locator(selector) as never, selector).catch(() => null)
      if (result) return result
    }
    for (const name of CONSENT_ROLE_NAMES) {
      const result = await tryClick(rootLocator.getByRole('button', { name }) as never, String(name)).catch(() => null)
      if (result) return result
    }
    return { dismissed: false }
  }

  const widgets = createWidgetsFacade({
    wc,
    snapshotLocator: (target, options) => snapshotBrowserRunLocator(wc, target, options, trace) as never,
    roots: {
      locator: (selector: string) => rootLocator.locator(selector) as never,
      getByRole: (role: string, roleOptions?: { name?: string | RegExp; exact?: boolean }) =>
        rootLocator.getByRole(role, roleOptions ?? {}) as never,
      getByText: (text: string | RegExp, textOptions?: { exact?: boolean }) =>
        rootLocator.getByText(text, textOptions ?? {}) as never,
      getByLabel: (text: string | RegExp, labelOptions?: { exact?: boolean }) =>
        rootLocator.getByLabel(text, labelOptions ?? {}) as never,
      getByPlaceholder: (text: string | RegExp, placeholderOptions?: { exact?: boolean }) =>
        rootLocator.getByPlaceholder(text, placeholderOptions ?? {}) as never,
    },
    getObservation: options.getObservation,
    recordAction: options.recordAction,
  })

  return {
    ...rootLocator,
    ...widgets,
    observe: (observeOptions: { compact?: boolean } = {}) => (
      observeOptions.compact ? getBrowserPageSession(wc).compactObserve() : options.getObservation()
    ),
    dismissConsent,
    findLinks: (query: { text?: string; href?: string } = {}, limit?: number) => (
      withLocatorVerbsLazy(getBrowserPageSession(wc).findLinks(query, limit))
    ),
    search: (query: string, limit?: number) => (
      withLocatorVerbsLazy(getBrowserPageSession(wc).searchText(query, limit))
    ),
    parseHtml: (html: string) => getBrowserPageSession(wc).parseHtml(html),
    snapshot: async (snapshotOptions: { maxChars?: number } = {}) => options.getVisibleDom(snapshotOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
    visibleDom: (visibleOptions: { maxChars?: number } = {}) => options.getVisibleDom(visibleOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
    controls: async () => {
      const observation = await options.getObservation()
      return Array.isArray(observation.controls) ? observation.controls : []
    },
    selectOption: async (input: { control: string | RegExp; option: string | RegExp }) => {
      const result = await selectModernControlOption(wc, input)
      await sleep(120)
      await options.recordAction?.({
        action: 'SELECT',
        source: 'tab.radiuswright.selectOption',
        ok: result.ok !== false,
        target: 'modern control',
        elementHtml: typeof result.controlElementHtml === 'string' ? result.controlElementHtml : undefined,
        node_id: typeof result.controlNodeId === 'string' ? result.controlNodeId : undefined,
        option: typeof input.option === 'string' ? input.option : typeof result.optionText === 'string' ? result.optionText : undefined,
        mode: typeof result.mode === 'string' ? result.mode : undefined,
      })
      return {
        ...result,
        observation: await options.getObservation(),
      }
    },
    expectPopup: async (callback: () => unknown | Promise<unknown>) => {
      if (typeof callback !== 'function') {
        throw new Error('tab.radiuswright.expectPopup expects a callback function.')
      }
      return options.captureTargetDelta(callback)
    },
    dragAndDrop,
  }
}
