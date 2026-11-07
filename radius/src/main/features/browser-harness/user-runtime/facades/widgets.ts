import type { WebContents } from 'electron'

import { sleep } from '../../operations/browser-harness-utils.ts'
import { runWithBrowserOperation, withBrowserOperationTimeout } from '../../page-session/operation-scope.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import { isRegExpLike } from '../locators/descriptors.ts'

// Composite setters for widgets whose value only changes through a commit
// protocol the agent has primitives for but no reliable playbook for:
// typed autocompletes (combobox), popup date pickers, and custom min/max
// range fields. Each setter drives the protocol once, re-reads the committed
// state (never trusting that the call "succeeded"), and on failure returns the
// observed options so the model's retry is informed rather than blind.

type LocatorLike = {
  click: (options?: { force?: boolean }) => Promise<unknown>
  fill: (value: string) => Promise<unknown>
  clear: () => Promise<unknown>
  type: (value: string) => Promise<unknown>
  press: (key: string) => Promise<unknown>
  isVisible: () => Promise<unknown>
  isEnabled: () => Promise<unknown>
  count: () => Promise<unknown>
  getAttribute: (name: string) => Promise<unknown>
  evaluate: (source: (node: Element) => unknown) => Promise<unknown>
  first: () => LocatorLike
  all: () => Promise<LocatorLike[]>
}

type RootLocators = {
  locator: (selector: string) => LocatorLike
  getByRole: (role: string, options?: { name?: string | RegExp; exact?: boolean }) => LocatorLike
  getByText: (text: string | RegExp, options?: { exact?: boolean }) => LocatorLike
  getByLabel?: (text: string | RegExp, options?: { exact?: boolean }) => LocatorLike
  getByPlaceholder?: (text: string | RegExp, options?: { exact?: boolean }) => LocatorLike
}

type WidgetTarget = {
  locator: LocatorLike
  text: string
  ref?: string
  role?: string
  disabled?: boolean
  href?: string
}

export type WidgetsFacadeOptions = {
  snapshotLocator: (locator: LocatorLike, options: boolean) => Promise<WidgetTarget[]>
  wc: WebContents
  roots: RootLocators
  getObservation: () => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

// Duck-type on the one method every locator flavour has. The builder's
// locators are Proxies (and may be functions in another realm), so neither a
// class check nor `typeof === 'object'` is reliable; requiring `evaluate` as well
// rejected real tab.radiuswright locators in Mind2Web traces.
function looksLikeLocator(target: unknown): target is LocatorLike {
  return Boolean(
    target &&
    (typeof target === 'object' || typeof target === 'function') &&
    typeof (target as Record<string, unknown>).click === 'function',
  )
}

function isNameLike(value: unknown): value is string | RegExp {
  return (typeof value === 'string' && value.trim().length > 0) || isRegExpLike(value)
}

export const WIDGET_TARGET_FORMS =
  'a locator, a string (tried as a CSS selector, then as the control\'s accessible name when no element matches), a RegExp for the accessible name, or { role, name } / { label } / { placeholder } / { text } / { selector }'

function normalize(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function matchesText(haystack: string, needle: string | RegExp, exact = false): boolean {
  const hay = normalize(haystack)
  // `instanceof RegExp` is false for a RegExp created in the browser_run vm
  // realm (`choose: /Las Vegas/`), which used to fall through to the string path
  // and compare against "/las vegas/": no option ever matched.
  if (isRegExpLike(needle)) return new RegExp(needle.source, needle.flags).test(hay)
  const want = normalize(needle)
  if (!want) return false
  return exact ? hay.toLowerCase() === want.toLowerCase() : hay.toLowerCase().includes(want.toLowerCase())
}

// matchesText for many haystacks against one needle: a RegExp needle is cloned
// once (on first use, where matchesText would first clone it) instead of per
// haystack. lastIndex is reset before each test so a g/y clone behaves like
// the fresh clone matchesText makes.
function textMatcher(needle: string | RegExp, exact = false): (haystack: string) => boolean {
  if (!isRegExpLike(needle)) return (haystack) => matchesText(haystack, needle, exact)
  let pattern: RegExp | undefined
  return (haystack) => {
    const hay = normalize(haystack)
    pattern ??= new RegExp(needle.source, needle.flags)
    pattern.lastIndex = 0
    return pattern.test(hay)
  }
}

// Reads the element's *committed* value: the input `.value` for form controls,
// the accessible value for ARIA widgets, else the trimmed text. This is the
// falsifiable signal — typed text that a combobox reverted to its last valid
// value will show the reverted value here, not what was typed.
// A locator flavour without evaluate() (a thin stand-in, another realm's
// object) still resolves; read its committed value the cheaper way.
async function evaluateOn(locator: LocatorLike, source: (node: Element) => unknown): Promise<unknown> {
  if (typeof locator.evaluate !== 'function') {
    const thin = locator as Partial<{ inputValue: () => Promise<unknown>; innerText: () => Promise<unknown> }>
    if (typeof thin.inputValue === 'function') return thin.inputValue().catch(() => '')
    if (typeof thin.innerText === 'function') return thin.innerText().catch(() => '')
    return ''
  }
  return locator.evaluate(source)
}

async function readCommitted(locator: LocatorLike, strict = false): Promise<string> {
  const value = await evaluateOn(locator, (node) => {
      const el = node as HTMLElement & { value?: unknown }
      if (el && typeof el.value === 'string') return el.value
      const aria = el?.getAttribute?.('aria-valuetext') || el?.getAttribute?.('value')
      if (aria) return aria
      return (el?.textContent || '').trim()
    }).catch(error => { if (strict) throw error; return '' })
  return normalize(value)
}

const OPTION_SELECTOR = '[role="option"], [role="listbox"] li, ul[role="listbox"] li, .autocomplete-suggestion, [class*="suggestion"]'

type WidgetMethod = 'setCombobox' | 'setDate' | 'setRange'
const WIDGET_ACTIONS = { setCombobox: 'COMBOBOX', setDate: 'DATE', setRange: 'RANGE' } as const

// A returned input primitive is progress, not proof of a committed value.
// Track dispatch independently, including input sent by an operation that throws.
function createWidgetProgress() {
  let phase = 'resolve_control'
  const completed = new Set<string>()
  const dispatched = new Set<string>()
  const errors: Array<{ phase: string; error: string }> = []
  return {
    set phase(value: string) { phase = value },
    get phase() { return phase },
    async step<T>(name: string, run: () => Promise<T>): Promise<T> {
      phase = name
      return runWithBrowserOperation({ assertActive: () => {}, onDispatch: () => { dispatched.add(name) } }, async () => {
        try {
          const result = await run()
          completed.add(name)
          return result
        } catch (error) {
          errors.push({ phase: name, error: error instanceof Error ? error.message : String(error) })
          throw error
        }
      })
    },
    snapshot(currentPhase = phase) {
      return {
        phase: currentPhase,
        inputDispatched: dispatched.size > 0,
        completedPhases: [...completed],
        dispatchedPhases: [...dispatched],
        phaseErrors: errors.map(error => ({ ...error })),
      }
    },
  }
}

export function createWidgetsFacade(options: WidgetsFacadeOptions): Record<string, unknown> {
  const { roots } = options

  // The control named by an accessible name: the first root that matches, in
  // the order a combobox-style control is usually exposed. Falls back to the
  // combobox locator so the caller's failure names the control it looked for.
  const byName = async (name: string | RegExp, exact?: boolean): Promise<LocatorLike> => {
    const candidates: LocatorLike[] = [
      roots.getByRole('combobox', { name, exact }),
      roots.getByRole('textbox', { name, exact }),
      roots.getByRole('searchbox', { name, exact }),
      ...(roots.getByLabel ? [roots.getByLabel(name, { exact })] : []),
      ...(roots.getByPlaceholder ? [roots.getByPlaceholder(name, { exact })] : []),
    ]
    for (const candidate of candidates) {
      const count = Number(await candidate.count().catch(() => 0))
      if (count > 0) return candidate
    }
    return candidates[0]
  }

  // Accepts what the sibling facades accept — models write all of these, and
  // the documented example passes a tab.radiuswright locator: a locator (or a
  // promise of one), a CSS selector, a RegExp/name for the control's accessible
  // name, or a descriptor { role, name } / { label } / { placeholder } /
  // { text } / { selector }.
  const resolve = async (target: unknown, label: string): Promise<LocatorLike> => {
    if (target && typeof (target as { then?: unknown }).then === 'function') target = await target
    if (looksLikeLocator(target)) return target
    if (typeof target === 'string' && target.trim()) {
      // A string is a CSS selector first ("#from", "[name=depart]"). When it
      // matches nothing, or is not a selector at all ("Start date"), it is the
      // control's accessible name — the form the target description advertises.
      const text = target.trim()
      const css = roots.locator(text)
      const cssCount = Number(await css.count().catch(() => -1))
      if (cssCount > 0) return css
      const named = await byName(text)
      if (Number(await named.count().catch(() => 0)) > 0) return named
      return cssCount >= 0 ? css : named
    }
    if (isRegExpLike(target)) return byName(target)
    if (target && typeof target === 'object') {
      const descriptor = target as Record<string, unknown>
      const exact = typeof descriptor.exact === 'boolean' ? descriptor.exact : undefined
      if (typeof descriptor.selector === 'string' && descriptor.selector.trim()) return roots.locator(descriptor.selector)
      if (typeof descriptor.css === 'string' && descriptor.css.trim()) return roots.locator(descriptor.css)
      if (typeof descriptor.role === 'string' && descriptor.role.trim()) {
        return roots.getByRole(descriptor.role.trim(), { name: isNameLike(descriptor.name) ? descriptor.name : undefined, exact })
      }
      if (isNameLike(descriptor.label) && roots.getByLabel) return roots.getByLabel(descriptor.label, { exact })
      if (isNameLike(descriptor.placeholder) && roots.getByPlaceholder) return roots.getByPlaceholder(descriptor.placeholder, { exact })
      if (isNameLike(descriptor.text)) return roots.getByText(descriptor.text, { exact })
      if (isNameLike(descriptor.name)) return byName(descriptor.name, exact)
    }
    throw new Error(`${label} expects ${WIDGET_TARGET_FORMS}.`)
  }

  // Inspect all choices for ambiguity; only the returned diagnostics are bounded.
  // Owned panels stay scoped even while empty or still loading.
  const visibleCount = async (candidates: LocatorLike[]): Promise<number> => {
    let count = 0
    for (const candidate of candidates) {
      if (await candidate.isVisible().catch(() => false)) count += 1
    }
    return count
  }

  const readVisibleOptions = async (scopeIds: string[]): Promise<{ options: WidgetTarget[]; unattributable: boolean }> => {
    if (scopeIds.length) {
      // Attribute selectors handle punctuation in IDs. An owned but not-yet-
      // rendered list must not fall back to another widget's global options.
      const selector = scopeIds.map(id => {
        const escaped = id.replace(/["\\]/g, '\\$&')
        return `[id="${escaped}"] [role="option"], [id="${escaped}"] li, [id="${escaped}"] .autocomplete-suggestion, [id="${escaped}"] [class*="suggestion"]`
      }).join(', ')
      return { options: await options.snapshotLocator(roots.locator(selector), true), unattributable: false }
    }
    const unattributable = (await visibleCount(await roots.getByRole('listbox').all())) > 1
    let targets = await options.snapshotLocator(roots.getByRole('option'), true)
    if (!targets.length) targets = await options.snapshotLocator(roots.locator(OPTION_SELECTOR), true)
    return { options: targets, unattributable }
  }

  const record = async (action: WidgetMethod, target: string, ok: boolean, extra: Record<string, unknown> = {}) => {
    await options.recordAction?.({
      action: WIDGET_ACTIONS[action],
      source: `tab.radiuswright.${action}`,
      ok,
      target,
      ...extra,
    })
  }

  const runRecordedWidget = async (
    method: WidgetMethod, target: string, progress: ReturnType<typeof createWidgetProgress>,
    run: () => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    let result: Record<string, unknown>
    try {
      result = await run()
    } catch (error) {
      await record(method, target, false, {
        ...progress.snapshot(), code: 'action_failed', error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
    const evidence = progress.snapshot()
    await record(method, target, result.ok === true, {
      ...evidence, code: result.code, mode: result.mode,
      ...(typeof result.error === 'string' ? { error: result.error } : {}),
    })
    return { ...result, ...evidence, observation: await options.getObservation() }
  }

  /**
   * Type into an autocomplete/combobox and COMMIT by selecting a suggestion —
   * never by pressing Enter (which submits the surrounding form with the
   * uncommitted value). Verifies the committed display value stuck; on failure
   * returns the observed option list.
   */
  const setCombobox = async (
    target: unknown,
    text: string,
    setOptions: { choose?: string | RegExp; exact?: boolean; timeoutMs?: number; expectUrl?: string | RegExp } = {},
  ): Promise<Record<string, unknown>> => {
    for (const key of Object.keys(setOptions)) {
      if (!['choose', 'exact', 'timeoutMs', 'expectUrl'].includes(key)) {
        throw new Error(`setCombobox received unsupported option "${key}". Supported options: choose, exact, timeoutMs, expectUrl. No action was started.`)
      }
    }
    if (setOptions.expectUrl !== undefined && !isNameLike(setOptions.expectUrl)) throw new Error('setCombobox expectUrl must be a URL string or RegExp. No action was started.')
    const query = String(text ?? '')
    const progress = createWidgetProgress()
    const choose = setOptions.choose ?? query
    const timeoutMs = Math.min(Math.max(Number(setOptions.timeoutMs) || 6_000, 1_000), 15_000)
    const deadline = Date.now() + timeoutMs - 150
    const beforeUrl = options.wc.getURL()
    const expectedUrl = setOptions.expectUrl
    const matchesUrl = (url: string) => expectedUrl !== undefined && (isRegExpLike(expectedUrl)
      ? new RegExp(expectedUrl.source, expectedUrl.flags).test(url)
      : url === new URL(expectedUrl, beforeUrl).href)
    let pageChanged = false
    let phase = 'resolve_control'
    let inputDispatched = false
    let queryEntered = false
    let selectionDispatched = false
    let selectionAttempted = false
    let chosen: WidgetTarget | undefined
    let visible: WidgetTarget[] = []
    let committed = ''
    let sameDocumentUrl = beforeUrl
    const route = (url: string) => { const parsed = new URL(url); return parsed.origin + parsed.pathname }
    const changedRoute = () => route(options.wc.getURL()) !== route(sameDocumentUrl)
    const navigation = (_event: unknown, url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame === false) return
      if (inPlace) sameDocumentUrl = url
      else pageChanged = true
    }
    const assertPage = () => {
      // Query/hash updates are common while typing. The pinned control ref
      // and document token still fence replacement; a real navigation always
      // trips the event fence, even when its URL is unchanged.
      pageChanged ||= changedRoute()
      if (pageChanged && phase !== 'verify_navigation') throw new Error('The page navigated during setCombobox. Observe the new page before taking another action.')
    }
    options.wc.on?.('did-start-navigation', navigation)
    let result: Record<string, unknown>
    try {
      result = await withBrowserOperationTimeout(() => runWithBrowserOperation({
        assertActive: assertPage,
        onDispatch: () => {
          if (phase === 'verify_navigation') throw new Error('No further input is allowed after selection.')
          inputDispatched = true; if (phase === 'select_option') selectionDispatched = true
        },
      }, async () => {
        const controls = await progress.step('resolve_control', async () => options.snapshotLocator(await resolve(target, 'tab.radiuswright.setCombobox'), false))
        if (controls.length !== 1) return { ok: false, code: controls.length ? 'ambiguous_control' : 'missing_control', error: `Expected one visible control; found ${controls.length}. No input was sent.` }
        const locator = controls[0].locator
        phase = 'enter_query'
        await progress.step('focus_query', () => locator.click())
        await progress.step('clear_query', () => locator.clear())
        await progress.step('enter_query', () => locator.type(query))
        queryEntered = true
        const typedValue = await readCommitted(locator, true)
        phase = 'resolve_option'
        for (;;) {
          assertPage()
          if (Number(await locator.count()) !== 1) return { ok: false, code: 'control_changed', error: 'The original control was removed or its document changed. Observe the page; no selection was retried.' }
          const scope = normalize(await evaluateOn(locator, node => node.getAttribute('aria-controls') || node.getAttribute('aria-owns') || ''))
          const read = await readVisibleOptions(scope ? scope.split(/\s+/) : [])
          visible = read.options
          if (read.unattributable) return { ok: false, code: 'unattributable_options', error: 'Multiple suggestion panels are open and options cannot be attributed to this field. No suggestion was clicked.' }
          const matchesChoice = textMatcher(choose, setOptions.exact)
          const matches = visible.filter(option => !option.disabled && matchesChoice(option.text))
          if (matches.length > 1) return { ok: false, code: 'ambiguous_match', error: `The choice matches ${matches.length} concrete options. No suggestion was clicked. Use an exact label from availableOptions.` }
          if (matches.length === 1) { chosen = matches[0]; break }
          if (Date.now() >= deadline) return { ok: false, code: 'no_match', error: 'No selectable suggestion matched. An autocomplete is not set until an option is selected; use an exact label from availableOptions.' }
          await sleep(100)
        }
        if (chosen.href && expectedUrl === undefined) return { ok: false, code: 'navigation_option', error: 'The matching suggestion contains a navigation link. Set expectUrl to the intended URL to verify navigation, or choose a field-value option. No suggestion was clicked.' }
        if (chosen.href && !matchesUrl(new URL(chosen.href, beforeUrl).href)) return { ok: false, code: 'unexpected_destination', error: 'The suggestion destination does not match expectUrl. No suggestion was clicked. Inspect availableChoices and select the intended destination.' }
        phase = 'select_option'
        assertPage()
        selectionAttempted = true
        try {
          const selectedLocator = chosen.locator
          await progress.step('select_option', () => selectedLocator.click())
        } catch (error) {
          // The navigation fence can end a click after it has already caused
          // navigation. Only the explicit URL postcondition can prove success.
          if (!(expectedUrl !== undefined && pageChanged && selectionDispatched)) throw error
        }
        if (expectedUrl !== undefined) {
          phase = 'verify_navigation'
          for (;;) {
            const url = options.wc.getURL()
            pageChanged ||= url !== beforeUrl
            if (pageChanged && matchesUrl(url)) return { ok: true, code: 'navigated' }
            if (Date.now() >= deadline) return { ok: false, code: 'navigation_not_observed', error: 'The suggestion was clicked once, but the expected URL was not observed. Observe the current page before retrying.' }
            await sleep(100)
          }
        }
        // Only reads may repeat after selection. A successful click alone is
        // not evidence that the field committed; an unchanged query is not a value.
        phase = 'verify_commit'
        for (;;) {
          assertPage()
          if (Number(await locator.count()) !== 1) return { ok: false, code: 'control_changed', error: 'Selection removed the original control or changed its document. Observe the page before retrying; selection was not repeated.' }
          committed = await readCommitted(locator, true)
          const expanded = await locator.getAttribute('aria-expanded')
          const dismissed = !(await chosen.locator.isVisible()) || expanded === 'false'
          if (committed && matchesText(committed, chosen.text, true) && (committed !== typedValue || dismissed)) return { ok: true, code: 'committed' }
          if (Date.now() >= deadline) return { ok: false, code: 'commit_not_observed', error: 'The suggestion was clicked once, but its exact value was not observed in the field. Observe the current state before retrying.' }
          await sleep(100)
        }
      }), timeoutMs, 'setCombobox')
    } catch (error) {
      pageChanged ||= changedRoute()
      result = { ok: false, code: pageChanged ? 'page_changed' : 'action_failed', error: error instanceof Error ? error.message : String(error) }
    } finally {
      options.wc.removeListener?.('did-start-navigation', navigation)
    }
    await record('setCombobox', normalize(query), result.ok === true, {
      ...progress.snapshot(phase),
      option: chosen?.text, code: result.code, phase, queryEntered,
      inputDispatched, selectionAttempted, selectionDispatched, pageChanged,
      ...(typeof result.error === 'string' ? { error: result.error } : {}),
    })
    return {
      ...progress.snapshot(phase),
      ...result, phase, committed, chosen: chosen?.text,
      selectedTarget: chosen ? { ref: chosen.ref, text: chosen.text, role: chosen.role, href: chosen.href } : undefined,
      inputDispatched, selectionAttempted, selectionDispatched, pageChanged,
      beforeUrl, afterUrl: options.wc.getURL(),
      availableOptions: visible.slice(0, 30).map(option => option.text),
      availableChoices: visible.slice(0, 30).map(({ text, ref, role, disabled, href }) => ({ text, ref, role, disabled, href })),
      observation: await options.getObservation(),
    }
  }

  /**
   * Set a date input, escalating from a direct fill to driving the picker
   * popup when the input is readonly/disabled or the value does not stick.
   * `value` is matched loosely against the committed display value.
   */
  const setDate = async (
    target: unknown,
    value: string,
    setOptions: { dayName?: string | RegExp; monthName?: string | RegExp; timeoutMs?: number; maxMonthSteps?: number } = {},
  ): Promise<Record<string, unknown>> => {
    const wanted = String(value ?? '')
    const progress = createWidgetProgress()
    return runRecordedWidget('setDate', wanted, progress, async () => {
      const locator = await progress.step('resolve_control', () => resolve(target, 'tab.radiuswright.setDate'))
      const maxMonthSteps = Math.min(Math.max(Number(setOptions.maxMonthSteps) || 12, 0), 24)

      // Direct fill may legitimately fail on a picker-only input. Keep that
      // receipt even when the calendar fallback later succeeds.
      const readonly = normalize(await locator.getAttribute('readonly').catch(() => null))
      const enabled = Boolean(await locator.isEnabled().catch(() => true))
      if (!readonly && enabled) {
        const filled = await progress.step('fill_date', () => locator.fill(wanted)).then(() => true, error => {
          if (progress.snapshot().dispatchedPhases.includes('fill_date')) throw error
          return false
        })
        if (filled) {
          const committed = await progress.step('verify_fill', () => readCommitted(locator, true))
          if (committed && matchesText(committed, wanted, false)) {
            return { ok: true, code: 'committed', mode: 'fill', committed }
          }
        }
      }

      await progress.step('open_picker', () => locator.click())
      await sleep(250)
      const dayName = setOptions.dayName ?? String(Number.parseInt(wanted.replace(/.*?(\d{1,2}).*/, '$1'), 10) || wanted)
      const monthName = setOptions.monthName
      progress.phase = 'resolve_calendar'
      // These lookups are page-global; never guess between two calendars.
      const visibleGridCount = Number(await roots.getByRole('grid').count().catch(() => 0)) || 0
      if (visibleGridCount > 1) {
        return {
          ok: false, code: 'ambiguous_calendar', mode: 'picker',
          error: `The date picker shows ${visibleGridCount} calendars (e.g. start/end or check-in/check-out). setDate will not guess which one to click. Drive this calendar manually: scope locators under the grid whose header matches your target month, click the day cell there, then re-read the input's committed value.`,
          committed: await readCommitted(locator),
        }
      }

      const clickDayIfPresent = async (): Promise<boolean> => {
        progress.phase = 'resolve_day'
        for (const candidate of [roots.getByRole('gridcell', { name: dayName }), roots.getByRole('button', { name: dayName })]) {
          const cell = candidate.first()
          if ((await cell.isVisible().catch(() => false)) && (await cell.isEnabled().catch(() => true))) {
            await progress.step('select_day', () => cell.click())
            return true
          }
        }
        return false
      }

      const headerMatchesMonth = async (): Promise<boolean> => {
        progress.phase = 'resolve_month'
        if (!monthName) return true
        const observation = await options.getObservation().catch(() => ({}))
        const headings = Array.isArray((observation as Record<string, unknown>).headings)
          ? (observation as Record<string, unknown>).headings as Array<{ text?: unknown }>
          : []
        return headings.some((heading) => matchesText(String(heading.text ?? ''), monthName, false))
      }

      for (let step = 0; step <= maxMonthSteps; step += 1) {
        if (await headerMatchesMonth() && await clickDayIfPresent()) {
          await sleep(150)
          const committed = await progress.step('verify_commit', () => readCommitted(locator, true))
          const ok = Boolean(committed) && (matchesText(committed, wanted, false) || matchesText(committed, dayName, false))
          return {
            ok, code: ok ? 'committed' : 'commit_not_observed', mode: 'picker', committed,
            ...(ok ? {} : { error: 'Clicked a day cell but the committed value did not update as expected.' }),
          }
        }
        if (step === maxMonthSteps) break
        const next = roots.getByRole('button', { name: /next|forward|›|»/i }).first()
        if (!(await next.isVisible().catch(() => false))) break
        await progress.step('navigate_month', () => next.click())
        await sleep(200)
      }
      return {
        ok: false, code: 'day_not_reachable', mode: 'picker',
        error: 'Could not set the date. Direct fill was rejected or reverted, and the picker day cell was not reachable. Pass { monthName, dayName } to guide navigation, or drive the calendar manually.',
        committed: await readCommitted(locator),
      }
    })
  }

  /**
   * Set a custom min/max range (price, radius) by filling both fields and
   * committing. Prefers the custom fields over a preset bucket; verifies the
   * committed values and, when given, a URL parameter reflecting the range.
   */
  const setRange = async (
    setOptions: {
      minField?: unknown
      maxField?: unknown
      min?: string | number
      max?: string | number
      apply?: unknown
      verifyUrlParam?: string
    } = {},
  ): Promise<Record<string, unknown>> => {
    const progress = createWidgetProgress()
    return runRecordedWidget('setRange', `${setOptions.min ?? ''}-${setOptions.max ?? ''}`, progress, async () => {
      const minField = setOptions.minField != null
        ? await progress.step('resolve_min', () => resolve(setOptions.minField, 'tab.radiuswright.setRange minField')) : null
      const maxField = setOptions.maxField != null
        ? await progress.step('resolve_max', () => resolve(setOptions.maxField, 'tab.radiuswright.setRange maxField')) : null
      if (!minField && !maxField) throw new Error('tab.radiuswright.setRange needs at least one of { minField, maxField }.')

      const fillField = async (name: string, field: LocatorLike | null, value: string | number | undefined) => {
        if (!field || value == null) return
        await progress.step(`focus_${name}`, () => field.click())
        await progress.step(`fill_${name}`, () => field.fill(String(value)))
      }
      await fillField('min', minField, setOptions.min)
      await fillField('max', maxField, setOptions.max)

      // A failed input must retain its successful prefix, not be swallowed and
      // followed by Apply or reported as a verified range.
      if (setOptions.apply != null) {
        const apply = await progress.step('resolve_apply', () => resolve(setOptions.apply, 'tab.radiuswright.setRange apply'))
        await progress.step('apply', () => apply.click())
      } else {
        const last = maxField ?? minField
        if (!last) throw new Error('No range field is available to commit.')
        await progress.step('commit_enter', () => last.press('Enter'))
        await progress.step('commit_blur', () => last.press('Tab'))
      }
      await sleep(400)

      const committedMin = minField ? await progress.step('verify_min', () => readCommitted(minField, true)) : undefined
      const committedMax = maxField ? await progress.step('verify_max', () => readCommitted(maxField, true)) : undefined
      progress.phase = 'verify_commit'
      const url = options.wc.getURL()
      const urlOk = setOptions.verifyUrlParam ? url.includes(setOptions.verifyUrlParam) : undefined
      const minOk = setOptions.min == null || matchesText(committedMin ?? '', String(setOptions.min), false)
      const maxOk = setOptions.max == null || matchesText(committedMax ?? '', String(setOptions.max), false)
      const ok = minOk && maxOk && urlOk !== false
      return {
        ok, code: ok ? 'committed' : 'commit_not_observed', committedMin, committedMax, url,
        ...(urlOk !== undefined ? { urlParamPresent: urlOk } : {}),
        ...(ok ? {} : { error: 'Range fields did not commit the requested values. Confirm you targeted the custom min/max inputs (not a preset bucket) and that an Apply step is needed.' }),
      }
    })
  }

  return { setCombobox, setDate, setRange }
}
