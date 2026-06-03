import type { Rectangle, WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_VISIBLE_DOM_LIMIT } from '../constants.ts'
import {
  createBrowserRunFrameLocator,
  createBrowserRunLocator,
  runLocatorAction,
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
import {
  descriptorTargetSummary,
  type BrowserRunActionTraceRecorder,
} from '../action-trace.ts'

type BrowserRunDragAndDropStrategy = 'auto' | 'native' | 'synthetic'

// Stable selectors for the common consent-management frameworks, tried before a
// generic accept-by-role pass. Ordered accept-first (the reliable unblock);
// callers wanting "reject" can still click a specific control themselves.
const CONSENT_SELECTORS = [
  '#onetrust-accept-btn-handler',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  '#CybotCookiebotDialogBodyButtonAccept',
  '#didomi-notice-agree-button',
  '#truste-consent-button',
  '.osano-cm-accept-all',
  '[data-testid="uc-accept-all-button"]',
  '.qc-cmp2-summary-buttons button[mode="primary"]',
  '.fc-cta-consent',
  '#onetrust-reject-all-handler',
]
const CONSENT_ROLE_NAMES = [
  /^accept all cookies$/i,
  /^accept all$/i,
  /^allow all$/i,
  /^i accept$/i,
  /^accept cookies$/i,
  /^accept$/i,
  /^agree$/i,
  /^allow$/i,
  /^got it$/i,
]

export type SolwrightFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  getObservation: () => Promise<Record<string, unknown>>
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  captureTargetDelta: (action: () => unknown | Promise<unknown>) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

async function selectModernControlOption(
  wc: WebContents,
  input: { control: unknown; option: unknown },
): Promise<Record<string, unknown>> {
  const controlMatcher = serializeBrowserRunTextMatcher(input.control, 'tab.solwright.selectOption control')
  const optionMatcher = serializeBrowserRunTextMatcher(input.option, 'tab.solwright.selectOption option')
  return getBrowserPageSession(wc).selectModernControlOption(controlMatcher, optionMatcher)
}

/**
 * Sol-flavoured Playwright facade plus observation helpers, control listing,
 * combobox/listbox selection, popup capture, and the dual-strategy
 * native+synthetic drag-and-drop.
 */
export function createSolwrightFacade(options: SolwrightFacadeOptions): Record<string, unknown> {
  const { wc } = options
  const trace = { source: 'tab.solwright', recordAction: options.recordAction }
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
    const sourceDescriptor = browserRunLocatorDescriptorFromTarget(input?.source, 'tab.solwright.dragAndDrop source')
    const targetDescriptor = browserRunLocatorDescriptorFromTarget(input?.target, 'tab.solwright.dragAndDrop target')
    const strategy: BrowserRunDragAndDropStrategy = input?.strategy === 'native' || input?.strategy === 'synthetic'
      ? input.strategy
      : 'auto'
    let nativeResult: Record<string, unknown> | undefined
    if (strategy === 'native' || strategy === 'auto') {
      const sourceBox = await runLocatorAction(wc, sourceDescriptor, 'boundingBox') as Rectangle | null
      const targetBox = await runLocatorAction(wc, targetDescriptor, 'boundingBox') as Rectangle | null
      if (!sourceBox || !targetBox) {
        if (strategy === 'native') {
          throw new Error('tab.solwright.dragAndDrop could not resolve source/target boxes for native drag.')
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
          source: 'tab.solwright.dragAndDrop',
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
      source: 'tab.solwright.dragAndDrop',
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

  return {
    ...rootLocator,
    observe: (observeOptions: { compact?: boolean } = {}) => (
      observeOptions.compact ? getBrowserPageSession(wc).compactObserve() : options.getObservation()
    ),
    dismissConsent,
    findLinks: (query: { text?: string; href?: string } = {}, limit?: number) => getBrowserPageSession(wc).findLinks(query, limit),
    search: (query: string, limit?: number) => getBrowserPageSession(wc).searchText(query, limit),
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
        source: 'tab.solwright.selectOption',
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
        throw new Error('tab.solwright.expectPopup expects a callback function.')
      }
      return options.captureTargetDelta(callback)
    },
    dragAndDrop,
  }
}
