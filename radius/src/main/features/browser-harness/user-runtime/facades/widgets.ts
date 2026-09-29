import type { WebContents } from 'electron'

import { sleep } from '../../operations/browser-harness-utils.ts'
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

export type WidgetsFacadeOptions = {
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
  if (isRegExpLike(needle)) return needle.test(hay)
  const want = normalize(needle)
  if (!want) return false
  return exact ? hay.toLowerCase() === want.toLowerCase() : hay.toLowerCase().includes(want.toLowerCase())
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

async function readCommitted(locator: LocatorLike): Promise<string> {
  const value = await evaluateOn(locator, (node) => {
      const el = node as HTMLElement & { value?: unknown }
      if (el && typeof el.value === 'string') return el.value
      const aria = el?.getAttribute?.('aria-valuetext') || el?.getAttribute?.('value')
      if (aria) return aria
      return (el?.textContent || '').trim()
    }).catch(() => '')
  return normalize(value)
}

const OPTION_SELECTOR = '[role="option"], [role="listbox"] li, ul[role="listbox"] li, .autocomplete-suggestion, [class*="suggestion"]'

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

  // Collect the currently-visible suggestion option texts, bounded, for the
  // informed-error payload and for choosing a match. When `scopeId` is set (the
  // combobox's aria-controls/aria-owns listbox), options are scoped to that
  // listbox so a sibling autocomplete's open portal cannot be matched instead.
  const visibleCount = async (candidates: LocatorLike[]): Promise<number> => {
    let count = 0
    for (const candidate of candidates) {
      if (await candidate.isVisible().catch(() => false)) count += 1
    }
    return count
  }

  const readVisibleOptions = async (
    limit = 12,
    scopeId?: string,
  ): Promise<{ options: Array<{ index: number; text: string; locator: LocatorLike }>; unattributable: boolean }> => {
    let candidates: LocatorLike[] = []
    let scoped = false
    if (scopeId) {
      const escaped = scopeId.replace(/["\\]/g, '\\$&')
      candidates = await roots.locator(`#${escaped} [role="option"], #${escaped} li, [aria-labelledby~="${escaped}"] [role="option"]`).all().catch(() => [])
      scoped = candidates.length > 0
    }
    if (candidates.length === 0) {
      candidates = await roots.getByRole('option').all().catch(() => [])
    }
    if (candidates.length === 0) {
      candidates = await roots.locator(OPTION_SELECTOR).all().catch(() => [])
    }
    // A global (unscoped) search cannot attribute options to THIS field when
    // more than one suggestion panel is open — clicking would gamble on a
    // sibling widget. The caller must refuse instead of acting.
    const unattributable = !scoped
      && (await visibleCount(await roots.getByRole('listbox').all().catch(() => []))) > 1
    const out: Array<{ index: number; text: string; locator: LocatorLike }> = []
    for (let index = 0; index < candidates.length && out.length < limit; index += 1) {
      const locator = candidates[index]
      if (!(await locator.isVisible().catch(() => false))) continue
      const text = normalize(await evaluateOn(locator, (node) => (node as HTMLElement).innerText || node.textContent || '').catch(() => ''))
      if (text) out.push({ index, text, locator })
    }
    return { options: out, unattributable }
  }

  const record = async (action: string, target: string, ok: boolean, extra: Record<string, unknown> = {}) => {
    await options.recordAction?.({
      action: 'TYPE',
      source: `tab.radiuswright.${action}`,
      ok,
      target,
      ...extra,
    })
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
    setOptions: { choose?: string | RegExp; exact?: boolean; timeoutMs?: number } = {},
  ): Promise<Record<string, unknown>> => {
    const locator = await resolve(target, 'tab.radiuswright.setCombobox')
    const query = String(text ?? '')
    const choose = setOptions.choose ?? query
    const timeoutMs = Math.min(Math.max(Number(setOptions.timeoutMs) || 6_000, 1_000), 15_000)

    // The listbox this combobox owns (ARIA), so options are scoped to it rather
    // than to any open portal on the page. Read after focus, since some widgets
    // only set aria-controls once expanded.
    const listboxId = async (): Promise<string | undefined> => {
      const id = normalize(await evaluateOn(locator, (node) => node.getAttribute('aria-controls') || node.getAttribute('aria-owns') || '')
        .catch(() => ''))
      // aria-controls may list multiple ids; scope to the first.
      return id ? id.split(/\s+/)[0] : undefined
    }

    const attempt = async (): Promise<{ ok: boolean; committed: string; chosen?: string; options: string[]; unattributable?: boolean }> => {
      await locator.click().catch(() => undefined)
      await locator.clear().catch(() => undefined)
      await locator.type(query)
      const scopeId = await listboxId()
      // Wait a render cycle for the portal-rendered suggestion panel; acting in
      // the same beat races it.
      const deadline = Date.now() + timeoutMs
      let visible: Array<{ text: string; locator: LocatorLike }> = []
      for (;;) {
        const read = await readVisibleOptions(12, scopeId)
        visible = read.options
        if (read.unattributable) {
          // Multiple suggestion panels are open and nothing ties these options
          // to THIS field — clicking would gamble on a sibling widget.
          return { ok: false, committed: await readCommitted(locator), options: visible.map((option) => option.text), unattributable: true }
        }
        const hit = visible.find((option) => matchesText(option.text, choose, setOptions.exact))
        if (hit) {
          await hit.locator.click().catch(() => undefined)
          await sleep(150)
          const committed = await readCommitted(locator)
          // Committed iff the field now reflects the chosen suggestion (or the
          // panel closed onto a non-empty committed value that contains it).
          const ok = committed.length > 0 && (matchesText(committed, choose, false) || matchesText(hit.text, committed, false))
          return { ok, committed, chosen: hit.text, options: visible.map((option) => option.text) }
        }
        if (Date.now() >= deadline) break
        await sleep(200)
      }
      return { ok: false, committed: await readCommitted(locator), options: visible.map((option) => option.text) }
    }

    let result = await attempt()
    if (!result.ok) {
      // Fail-fast: one reopen-and-retry, then yield to the model. Internal retry
      // loops lose fights with portal panels that self-dismiss on focus changes.
      await sleep(200)
      result = await attempt()
    }

    await record('setCombobox', normalize(query), result.ok, { option: result.chosen })
    if (result.ok) {
      return { ok: true, committed: result.committed, chosen: result.chosen, observation: await options.getObservation() }
    }
    return {
      ok: false,
      error: result.unattributable
        ? 'Multiple suggestion panels are open and this field exposes no aria-controls/aria-owns listbox, so the visible options cannot be attributed to it. Nothing was clicked. Close the other panel (press Escape or click elsewhere), or interact with the correct suggestion list directly.'
        : result.options.length > 0
          ? 'Typed text did not commit to a suggestion. An autocomplete is not set until an option is selected; pick from availableOptions (exact text) via { choose }.'
          : 'No suggestion options appeared for the typed text. The value is not committed. Try a different query, or set the field via a URL query parameter if the site supports it.',
      committed: result.committed,
      availableOptions: result.options,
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
    const locator = await resolve(target, 'tab.radiuswright.setDate')
    const wanted = String(value ?? '')
    const maxMonthSteps = Math.min(Math.max(Number(setOptions.maxMonthSteps) || 12, 0), 24)

    // 1. Direct fill — cheapest path; works for plain <input type="date"/text>.
    const readonly = normalize(await locator.getAttribute('readonly').catch(() => null))
    const enabled = Boolean(await locator.isEnabled().catch(() => true))
    if (!readonly && enabled) {
      await locator.fill(wanted).catch(() => undefined)
      const committed = await readCommitted(locator)
      if (committed && matchesText(committed, wanted, false)) {
        await record('setDate', wanted, true, { mode: 'fill' })
        return { ok: true, mode: 'fill', committed, observation: await options.getObservation() }
      }
    }

    // 2. Picker escalation: the input only accepts dates through the calendar UI
    // (Angular/readonly models). Open it and navigate to the target day cell.
    await locator.click().catch(() => undefined)
    await sleep(250)

    const dayName = setOptions.dayName ?? String(Number.parseInt(wanted.replace(/.*?(\d{1,2}).*/, '$1'), 10) || wanted)
    const monthName = setOptions.monthName

    // Dual-calendar layouts (check-in/check-out, start/end) render two visible
    // grids. The month check, day lookup, and next-button lookup below are all
    // page-global, so ANY action here could land in the wrong calendar —
    // monthName steers navigation within one calendar but cannot attribute a
    // grid to this field. Refuse unconditionally and ask for manual driving.
    const visibleGridCount = Number(await roots.getByRole('grid').count().catch(() => 0)) || 0
    if (visibleGridCount > 1) {
      await record('setDate', wanted, false, { mode: 'picker', ambiguous: true })
      return {
        ok: false,
        error: `The date picker shows ${visibleGridCount} calendars (e.g. start/end or check-in/check-out). setDate will not guess which one to click. Drive this calendar manually: scope locators under the grid whose header matches your target month, click the day cell there, then re-read the input's committed value.`,
        committed: await readCommitted(locator),
        observation: await options.getObservation(),
      }
    }

    const gridDayCell = () => {
      // Day cells are usually gridcell/button with the day number as the name.
      const byRole = roots.getByRole('gridcell', { name: dayName as string })
      return byRole
    }

    const clickDayIfPresent = async (): Promise<boolean> => {
      for (const candidate of [gridDayCell(), roots.getByRole('button', { name: dayName as string })]) {
        const cell = candidate.first()
        if ((await cell.isVisible().catch(() => false)) && (await cell.isEnabled().catch(() => true))) {
          await cell.click().catch(() => undefined)
          return true
        }
      }
      return false
    }

    const headerMatchesMonth = async (): Promise<boolean> => {
      if (!monthName) return true
      const observation = await options.getObservation().catch(() => ({}))
      const headings = Array.isArray((observation as Record<string, unknown>).headings)
        ? (observation as Record<string, unknown>).headings as Array<{ text?: unknown }>
        : []
      return headings.some((heading) => matchesText(String(heading.text ?? ''), monthName, false))
    }

    // Navigate months (if a monthName was given) then click the day.
    for (let step = 0; step <= maxMonthSteps; step += 1) {
      if (await headerMatchesMonth()) {
        if (await clickDayIfPresent()) {
          await sleep(150)
          const committed = await readCommitted(locator)
          const ok = Boolean(committed) && (matchesText(committed, wanted, false) || matchesText(committed, dayName, false))
          await record('setDate', wanted, ok, { mode: 'picker' })
          return {
            ok,
            mode: 'picker',
            committed,
            ...(ok ? {} : { error: 'Clicked a day cell but the committed value did not update as expected.' }),
            observation: await options.getObservation(),
          }
        }
      }
      if (step === maxMonthSteps) break
      const next = roots.getByRole('button', { name: /next|forward|›|»/i }).first()
      if (!(await next.isVisible().catch(() => false))) break
      await next.click().catch(() => undefined)
      await sleep(200)
    }

    await record('setDate', wanted, false, { mode: 'picker' })
    return {
      ok: false,
      error: 'Could not set the date. Direct fill was rejected or reverted, and the picker day cell was not reachable. Pass { monthName, dayName } to guide navigation, or drive the calendar manually.',
      committed: await readCommitted(locator),
      observation: await options.getObservation(),
    }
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
    const minField = setOptions.minField != null ? await resolve(setOptions.minField, 'tab.radiuswright.setRange minField') : null
    const maxField = setOptions.maxField != null ? await resolve(setOptions.maxField, 'tab.radiuswright.setRange maxField') : null
    if (!minField && !maxField) {
      throw new Error('tab.radiuswright.setRange needs at least one of { minField, maxField }.')
    }

    const fillField = async (field: LocatorLike | null, value: string | number | undefined) => {
      if (!field || value == null) return
      await field.click().catch(() => undefined)
      await field.fill(String(value)).catch(() => undefined)
    }
    await fillField(minField, setOptions.min)
    await fillField(maxField, setOptions.max)

    // Commit: an explicit Apply button if provided, else Enter+blur on the last
    // filled field (many sites apply on Enter; blur commits the rest).
    if (setOptions.apply != null) {
      await (await resolve(setOptions.apply, 'tab.radiuswright.setRange apply')).click().catch(() => undefined)
    } else {
      const last = maxField ?? minField
      await last?.press('Enter').catch(() => undefined)
      await last?.press('Tab').catch(() => undefined)
    }
    await sleep(400)

    const committedMin = minField ? await readCommitted(minField) : undefined
    const committedMax = maxField ? await readCommitted(maxField) : undefined
    const url = options.wc.getURL()
    const urlOk = setOptions.verifyUrlParam ? url.includes(setOptions.verifyUrlParam) : undefined

    const minOk = setOptions.min == null || matchesText(committedMin ?? '', String(setOptions.min), false)
    const maxOk = setOptions.max == null || matchesText(committedMax ?? '', String(setOptions.max), false)
    const ok = minOk && maxOk && urlOk !== false

    await record('setRange', `${setOptions.min ?? ''}-${setOptions.max ?? ''}`, ok, {})
    return {
      ok,
      committedMin,
      committedMax,
      url,
      ...(urlOk !== undefined ? { urlParamPresent: urlOk } : {}),
      ...(ok ? {} : { error: 'Range fields did not commit the requested values. Confirm you targeted the custom min/max inputs (not a preset bucket) and that an Apply step is needed.' }),
      observation: await options.getObservation(),
    }
  }

  return { setCombobox, setDate, setRange }
}
