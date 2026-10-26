import test from 'node:test'
import assert from 'node:assert/strict'

import { createWidgetsFacade } from '../../src/main/features/browser-harness/user-runtime/facades/widgets.ts'
import { noteBrowserInputDispatch } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'

// A scriptable locator stand-in. `value` is the committed value evaluate() reads;
// actions mutate it the way the corresponding real primitive would.
function makeInput(initial = '') {
  const state = { value: initial, readonly: null as string | null, enabled: true, clicks: 0 }
  const locator = {
    state,
    click: async () => { noteBrowserInputDispatch('Input.dispatchMouseEvent'); state.clicks += 1 },
    fill: async (value: string) => { if (state.enabled && state.readonly == null) { noteBrowserInputDispatch('Input.insertText'); state.value = value } },
    clear: async () => { noteBrowserInputDispatch('Input.dispatchKeyEvent'); state.value = '' },
    type: async (value: string) => { noteBrowserInputDispatch('Input.insertText'); /* typing alone never commits a combobox */ void value },
    press: async () => { noteBrowserInputDispatch('Input.dispatchKeyEvent') },
    isVisible: async () => true,
    isEnabled: async () => state.enabled,
    count: async () => 1,
    getAttribute: async (name: string) => (name === 'readonly' ? state.readonly : null),
    evaluate: async (fn: (node: unknown) => unknown) => fn({ value: state.value, getAttribute: () => null, textContent: state.value }),
    first: () => locator,
    all: async () => [locator],
  }
  return locator
}

function makeOption(text: string, onClick: () => void) {
  const locator = {
    click: async () => { noteBrowserInputDispatch('Input.dispatchMouseEvent'); onClick() },
    fill: async () => {},
    clear: async () => {},
    type: async () => {},
    press: async () => {},
    isVisible: async () => true,
    isEnabled: async () => true,
    count: async () => 1,
    getAttribute: async () => null,
    evaluate: async (fn: (node: unknown) => unknown) => fn({ innerText: text, textContent: text, getAttribute: () => null }),
    first: () => locator,
    all: async () => [locator],
  }
  return locator
}

function facadeWith(roots: Record<string, unknown>, wcUrl = 'https://site.test/') {
  const actions: Array<Record<string, unknown>> = []
  const facade = createWidgetsFacade({
    wc: { getURL: () => wcUrl } as never,
    roots: roots as never,
    snapshotLocator: async (locator) => Promise.all((await locator.all()).map(async locator => ({
      locator, text: String(await locator.evaluate(node => (node as HTMLElement).innerText || node.textContent || '')),
    }))),
    getObservation: async () => ({ url: wcUrl }),
    recordAction: async (entry) => { actions.push(entry) },
  })
  return { facade, actions }
}

test('setCombobox commits by clicking the matching suggestion and re-reads the committed value', async () => {
  const field = makeInput('')
  // Selecting the option commits "Las Vegas (LAS)" into the field, as a real
  // suggestion click would.
  const option = makeOption('Las Vegas (LAS)', () => { field.state.value = 'Las Vegas (LAS)' })
  const roots = {
    locator: () => field,
    getByRole: (role: string) => (role === 'option' ? { all: async () => [option], first: () => option } : field),
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)

  const result = await (facade.setCombobox as (t: unknown, text: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, 'Las Vegas', { choose: 'Las Vegas (LAS)' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.committed, 'Las Vegas (LAS)')
  assert.equal(result.chosen, 'Las Vegas (LAS)')
})

test('setCombobox returns the observed option list when nothing commits', async () => {
  const field = makeInput('SFO') // reverts to last valid value; never updates
  // Options exist but none match the requested choice, and clicking does not
  // commit — mirrors typing that never lands a suggestion.
  const optionA = makeOption('San Francisco (SFO)', () => {})
  const optionB = makeOption('San Jose (SJC)', () => {})
  const roots = {
    locator: () => field,
    getByRole: (role: string) => (role === 'option'
      ? { all: async () => [optionA, optionB], first: () => optionA }
      : field),
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)

  const result = await (facade.setCombobox as (t: unknown, text: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, 'Las Vegas', { choose: 'Las Vegas', timeoutMs: 1_000 },
  )
  assert.equal(result.ok, false)
  assert.deepEqual(result.availableOptions, ['San Francisco (SFO)', 'San Jose (SJC)'])
  assert.match(String(result.error), /not set until an option is selected|No suggestion options/)
})

test('a plain string target falls back to the accessible name when it matches no CSS selector', async () => {
  const field = makeInput('')
  const cssMiss = { ...makeInput(''), count: async () => { throw new Error("'Start date' is not a valid selector") } }
  const roots = {
    locator: () => cssMiss,
    getByRole: (_role: string, options?: { name?: unknown }) => (options?.name === 'Start date' ? field : { ...makeInput(''), count: async () => 0 }),
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)
  const result = await (facade.setDate as (t: unknown, v: string, o?: unknown) => Promise<Record<string, unknown>>)(
    'Start date', '2026-03-15',
  )
  assert.equal(result.ok, true)
  assert.equal(result.committed, '2026-03-15')
})

test('a string that matches a CSS selector is used as that selector', async () => {
  const field = makeInput('')
  const named = makeInput('')
  const roots = {
    locator: (selector: string) => (selector === '#depart' ? field : { ...makeInput(''), count: async () => 0 }),
    getByRole: () => named,
    getByText: () => named,
  }
  const { facade } = facadeWith(roots)
  const result = await (facade.setDate as (t: unknown, v: string, o?: unknown) => Promise<Record<string, unknown>>)(
    '#depart', '2026-03-15',
  )
  assert.equal(result.ok, true)
  assert.equal(field.state.value, '2026-03-15')
  assert.equal(named.state.value, '')
})

test('setDate uses a direct fill when the input accepts it', async () => {
  const field = makeInput('')
  const roots = { locator: () => field, getByRole: () => field, getByText: () => field }
  const { facade } = facadeWith(roots)

  const result = await (facade.setDate as (t: unknown, v: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, '2026-03-15',
  )
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'fill')
  assert.equal(result.committed, '2026-03-15')
})

test('setDate escalates to the picker when the input is readonly', async () => {
  const field = makeInput('')
  field.state.readonly = 'true' // fill is rejected; must drive the popup
  const dayCell = makeOption('15', () => { field.state.value = '2026-03-15' })
  const roots = {
    locator: () => field,
    getByRole: (role: string, opts?: { name?: unknown }) => {
      if (role === 'gridcell' || role === 'button') {
        const name = String(opts?.name ?? '')
        if (name === '15') return { first: () => dayCell, isVisible: async () => true }
        // The next-month button and others: present but harmless.
        return { first: () => ({ ...dayCell, click: async () => {}, isVisible: async () => false }), isVisible: async () => false }
      }
      return field
    },
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)

  const result = await (facade.setDate as (t: unknown, v: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, '2026-03-15', { dayName: '15' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'picker')
  assert.equal(result.committed, '2026-03-15')
})

test('setRange fills both custom fields, commits, and verifies committed values plus URL param', async () => {
  const minField = makeInput('')
  const maxField = makeInput('')
  let applied = false
  const applyButton = { ...makeOption('Apply', () => { applied = true }) }
  const roots = { locator: () => minField, getByRole: () => minField, getByText: () => minField }
  const { facade } = facadeWith(roots, 'https://shop.test/search?price_min=25&price_max=200')

  const result = await (facade.setRange as (o: unknown) => Promise<Record<string, unknown>>)({
    minField, maxField, min: 25, max: 200, apply: applyButton, verifyUrlParam: 'price_max=200',
  })
  assert.equal(applied, true)
  assert.equal(result.ok, true)
  assert.equal(result.committedMin, '25')
  assert.equal(result.committedMax, '200')
  assert.equal(result.urlParamPresent, true)
})

test('setRange reports failure when a committed value does not match the request', async () => {
  const minField = makeInput('')
  const maxField = makeInput('')
  maxField.state.enabled = false // max never commits (e.g. wrong field targeted)
  const roots = { locator: () => minField, getByRole: () => minField, getByText: () => minField }
  const { facade } = facadeWith(roots, 'https://shop.test/search')

  const result = await (facade.setRange as (o: unknown) => Promise<Record<string, unknown>>)({
    minField, maxField, min: 25, max: 200,
  })
  assert.equal(result.ok, false)
  assert.equal(result.committedMax, '')
  assert.match(String(result.error), /did not commit/)
})


// --- #4: combobox scopes options to its aria-controls listbox ---

test('setCombobox scopes suggestions to the field aria-controls listbox, not a sibling portal', async () => {
  const field = makeInput('')
  ;(field as { state: { value: string } }).state.value = ''
  // The field owns listbox "lb-from"; a sibling autocomplete portal also has an
  // option with the same text but must never be chosen.
  const correct = makeOption('Las Vegas (LAS)', () => { field.state.value = 'Las Vegas (LAS)' })
  const wrongSibling = makeOption('Las Vegas (LAS)', () => { field.state.value = 'WRONG SIBLING' })
  // aria-controls read comes through evaluate on the field.
  field.evaluate = async (fn: (node: unknown) => unknown) => fn({
    value: field.state.value,
    getAttribute: (name: string) => (name === 'aria-controls' || name === 'aria-owns' ? 'lb-from' : null),
    textContent: field.state.value,
  })
  const roots = {
    // Scoped selector query returns only the correct listbox's option.
    locator: (selector: string) => (selector.includes('lb-from')
      ? { all: async () => [correct], first: () => correct }
      : field),
    // Unscoped role query would return BOTH (sibling first) — must not be used.
    getByRole: (role: string) => (role === 'option'
      ? { all: async () => [wrongSibling, correct], first: () => wrongSibling }
      : field),
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)

  const result = await (facade.setCombobox as (t: unknown, text: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, 'Las Vegas', { choose: 'Las Vegas (LAS)' },
  )
  assert.equal(result.ok, true)
  assert.equal(result.committed, 'Las Vegas (LAS)')
})

// --- #5: setDate refuses to guess between multiple visible calendars ---

test('setDate refuses a dual-calendar picker instead of clicking the wrong grid — even with monthName', async () => {
  // monthName must NOT license guessing between two calendars: the day/next
  // lookups are page-global, so a match could land in the wrong calendar.
  for (const extra of [{ dayName: '15' }, { dayName: '15', monthName: 'March' }]) {
    const field = makeInput('')
    ;(field as { state: { readonly: string | null } }).state.readonly = 'true' // force picker escalation
    const roots = {
      locator: () => field,
      getByRole: (role: string) => {
        if (role === 'grid') return { count: async () => 2, first: () => field }
        return { first: () => ({ isVisible: async () => false, isEnabled: async () => false, click: async () => {} }), isVisible: async () => false }
      },
      getByText: () => field,
    }
    const { facade } = facadeWith(roots)

    const result = await (facade.setDate as (t: unknown, v: string, o?: unknown) => Promise<Record<string, unknown>>)(
      field, '2026-03-15', extra,
    )
    assert.equal(result.ok, false, `monthName=${'monthName' in extra} should still refuse`)
    assert.match(String(result.error), /2 calendars|will not guess/)
  }
})

test('setCombobox refuses to click when options cannot be attributed to the field (multiple open portals)', async () => {
  const field = makeInput('SFO')
  // The field exposes no aria-controls, and two listboxes are visibly open, so
  // the global option search cannot attribute a suggestion to THIS field.
  const siblingOption = makeOption('Las Vegas (LAS)', () => { field.state.value = 'WRONG SIBLING' })
  const visibleListbox = { isVisible: async () => true }
  const roots = {
    locator: () => field,
    getByRole: (role: string) => {
      if (role === 'listbox') return { all: async () => [visibleListbox, visibleListbox] }
      if (role === 'option') return { all: async () => [siblingOption], first: () => siblingOption }
      return field
    },
    getByText: () => field,
  }
  const { facade } = facadeWith(roots)

  const result = await (facade.setCombobox as (t: unknown, text: string, o?: unknown) => Promise<Record<string, unknown>>)(
    field, 'Las Vegas', { choose: 'Las Vegas (LAS)', timeoutMs: 1_000 },
  )
  assert.equal(result.ok, false)
  // The sibling option's click sets "WRONG SIBLING"; refusing means it never fires.
  assert.notEqual(field.state.value, 'WRONG SIBLING', 'no sibling option should have been clicked')
  assert.match(String(result.error), /cannot be attributed|Multiple suggestion panels/)
})

// --- target forms (Mind2Web traces passed all of these; only locators/strings used to resolve) ---

function recordingRoots(field: ReturnType<typeof makeInput>) {
  const calls: Array<[string, unknown, unknown]> = []
  const roots = {
    locator: (selector: string) => { calls.push(['locator', selector, undefined]); return field },
    getByRole: (role: string, options?: unknown) => { calls.push(['getByRole', role, options]); return field },
    getByText: (text: unknown, options?: unknown) => { calls.push(['getByText', text, options]); return field },
    getByLabel: (text: unknown, options?: unknown) => { calls.push(['getByLabel', text, options]); return field },
    getByPlaceholder: (text: unknown, options?: unknown) => { calls.push(['getByPlaceholder', text, options]); return field },
  }
  return { roots, calls }
}

test('setDate accepts a { role, name } descriptor and resolves it through getByRole', async () => {
  const field = makeInput('')
  const { roots, calls } = recordingRoots(field)
  const { facade } = facadeWith(roots)
  const setDate = facade.setDate as (target: unknown, value: string) => Promise<Record<string, unknown>>
  const result = await setDate({ role: 'textbox', name: 'Start date', exact: true }, '2026-03-15')
  assert.equal(result.ok, true)
  assert.deepEqual(calls[0], ['getByRole', 'textbox', { name: 'Start date', exact: true }])
})

test('setDate accepts a RegExp naming the control and tries combobox, textbox, searchbox, label, placeholder roots', async () => {
  const field = makeInput('')
  const { roots, calls } = recordingRoots(field)
  const { facade } = facadeWith(roots)
  const setDate = facade.setDate as (target: unknown, value: string) => Promise<Record<string, unknown>>
  const result = await setDate(/start date/i, '2026-03-15')
  assert.equal(result.ok, true)
  assert.deepEqual(calls.map((c) => c[0]), ['getByRole', 'getByRole', 'getByRole', 'getByLabel', 'getByPlaceholder'])
  assert.equal(String(calls[0][2] && (calls[0][2] as { name: RegExp }).name), String(/start date/i))
})

test('setDate accepts { label } and { placeholder } descriptors', async () => {
  const field = makeInput('')
  const { roots, calls } = recordingRoots(field)
  const { facade } = facadeWith(roots)
  const setDate = facade.setDate as (target: unknown, value: string) => Promise<Record<string, unknown>>
  await setDate({ label: 'Check-in' }, '2026-03-15')
  await setDate({ placeholder: 'MM/DD/YYYY' }, '2026-03-15')
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [['getByLabel', 'Check-in'], ['getByPlaceholder', 'MM/DD/YYYY']])
})

test('setDate accepts a promise of a locator and a locator without evaluate()', async () => {
  const field = makeInput('')
  const { roots } = recordingRoots(field)
  const { facade } = facadeWith(roots)
  const setDate = facade.setDate as (target: unknown, value: string) => Promise<Record<string, unknown>>
  const awaited = await setDate(Promise.resolve(field), '2026-03-15')
  assert.equal(awaited.ok, true)
  const { evaluate: _omit, ...withoutEvaluate } = field
  void _omit
  const thin = await setDate(withoutEvaluate, '2026-03-15')
  // Without evaluate() the committed value cannot be re-read; the setter must
  // still accept the locator instead of rejecting it as "not a locator".
  assert.equal(typeof thin.ok, 'boolean')
})

test('widget setters reject unusable targets with a message that lists the accepted forms', async () => {
  const field = makeInput('')
  const { roots } = recordingRoots(field)
  const { facade } = facadeWith(roots)
  const setDate = facade.setDate as (target: unknown, value: string) => Promise<Record<string, unknown>>
  await assert.rejects(() => setDate(42, '2026-03-15'), /expects a locator, a string \(tried as a CSS selector.* \{ role, name \}/)
})

test('setCombobox matches the chosen option with a RegExp created in another realm (browser_run vm)', async () => {
  const vm = await import('node:vm')
  const foreignRegExp = vm.runInNewContext('/Las Vegas/') as RegExp
  assert.equal(foreignRegExp instanceof RegExp, false, 'precondition: cross-realm RegExp fails instanceof')
  const field = makeInput('')
  const chosen: string[] = []
  const options = [makeOption('Las Vegas (LAS)', () => { chosen.push('Las Vegas (LAS)'); field.state.value = 'Las Vegas (LAS)' }), makeOption('Los Angeles (LAX)', () => { chosen.push('LAX') })]
  const optionsLocator = { all: async () => options, first: () => options[0] }
  const { facade } = facadeWith({ locator: () => field, getByRole: (role: string) => (role === 'option' ? optionsLocator : field), getByText: () => field })
  const setCombobox = facade.setCombobox as (target: unknown, text: string, options?: Record<string, unknown>) => Promise<Record<string, unknown>>
  const result = await setCombobox(field, 'Las', { choose: foreignRegExp })
  assert.deepEqual(chosen, ['Las Vegas (LAS)'])
  assert.equal(result.ok, true)
  assert.equal(result.committed, 'Las Vegas (LAS)')
})

function dateFixture({ grids = 1, onDay }: { grids?: number; onDay?: () => void } = {}) {
  const field = makeInput('')
  field.state.readonly = 'true'
  const day = makeOption('15', onDay ?? (() => { field.state.value = '2026-03-15' }))
  const roots = {
    locator: () => field,
    getByText: () => field,
    getByRole: (role: string, options?: { name?: unknown }) => {
      if (role === 'grid') return { count: async () => grids }
      if (role === 'gridcell' || options?.name === '15') return day
      return { first: () => ({ isVisible: async () => false }) }
    },
  }
  const { facade, actions } = facadeWith(roots)
  return { field, actions, setDate: facade.setDate as (target: unknown, value: string, options?: unknown) => Promise<Record<string, unknown>> }
}

test('date progress distinguishes a successful direct fill from picker fallback with a retained fill error', async () => {
  const direct = makeInput()
  const { facade, actions } = facadeWith({ locator: () => direct, getByRole: () => direct, getByText: () => direct })
  const result = await (facade.setDate as (t: unknown, v: string) => Promise<Record<string, unknown>>)(direct, '2026-03-15')
  assert.equal(result.phase, 'verify_fill')
  assert.equal(result.inputDispatched, true)
  assert.deepEqual(result.completedPhases, ['resolve_control', 'fill_date', 'verify_fill'])
  assert.equal(actions.at(-1)?.action, 'DATE')
  assert.equal(actions.at(-1)?.code, 'committed')

  const picker = dateFixture()
  picker.field.state.readonly = null
  picker.field.fill = async () => { throw new Error('picker-only field') }
  const fallback = await picker.setDate(picker.field, '2026-03-15', { dayName: '15' })
  assert.equal(fallback.ok, true)
  assert.equal(fallback.phase, 'verify_commit')
  assert.deepEqual(fallback.phaseErrors, [{ phase: 'fill_date', error: 'picker-only field' }])
  assert.deepEqual(fallback.dispatchedPhases, ['open_picker', 'select_day'])
  assert.deepEqual(picker.actions.at(-1)?.phaseErrors, fallback.phaseErrors)
})

test('date calendar ambiguity preserves opening progress without claiming a day was selected', async () => {
  const { field, setDate, actions } = dateFixture({ grids: 2 })
  const result = await setDate(field, '2026-03-15')
  assert.equal(result.code, 'ambiguous_calendar')
  assert.equal(result.phase, 'resolve_calendar')
  assert.deepEqual(result.completedPhases, ['resolve_control', 'open_picker'])
  assert.deepEqual(result.dispatchedPhases, ['open_picker'])
  assert.equal(actions.at(-1)?.ok, false)
})

test('date selection that throws after dispatch is recorded as uncertain and never verified', async () => {
  const { field, setDate, actions } = dateFixture({ onDay: () => { throw new Error('navigation interrupted day click') } })
  await assert.rejects(setDate(field, '2026-03-15', { dayName: '15' }), /navigation interrupted/)
  const trace = actions.at(-1)!
  assert.equal(trace.phase, 'select_day')
  assert.equal(trace.inputDispatched, true)
  assert.deepEqual(trace.dispatchedPhases, ['open_picker', 'select_day'])
  assert.deepEqual(trace.completedPhases, ['resolve_control', 'open_picker'])
  assert.equal(trace.error, 'navigation interrupted day click')
})

test('date selection returning without a changed value reports commit verification failure', async () => {
  const { field, setDate, actions } = dateFixture({ onDay: () => {} })
  const result = await setDate(field, '2026-03-15', { dayName: '15' })
  assert.equal(result.code, 'commit_not_observed')
  assert.equal(result.phase, 'verify_commit')
  assert.ok((result.completedPhases as string[]).includes('select_day'))
  assert.equal(actions.at(-1)?.ok, false)
})

test('widget preparation failure records the error without inventing input dispatch', async () => {
  const { setDate, actions } = dateFixture()
  await assert.rejects(setDate(42, '2026-03-15'), /expects a locator/)
  assert.equal(actions.at(-1)?.phase, 'resolve_control')
  assert.equal(actions.at(-1)?.inputDispatched, false)
  assert.deepEqual(actions.at(-1)?.completedPhases, [])
})

test('range maximum-fill failure preserves the minimum and does not continue to Apply', async () => {
  for (const dispatchBeforeError of [false, true]) {
    const min = makeInput()
    const max = makeInput()
    max.fill = async () => {
      if (dispatchBeforeError) noteBrowserInputDispatch('Input.insertText')
      throw new Error('maximum fill interrupted')
    }
    let applies = 0
    const apply = makeOption('Apply', () => { applies++ })
    const { facade, actions } = facadeWith({ locator: () => min, getByRole: () => min, getByText: () => min })
    await assert.rejects((facade.setRange as (o: unknown) => Promise<unknown>)({ minField: min, maxField: max, min: 25, max: 200, apply }), /maximum fill interrupted/)
    assert.equal(min.state.value, '25')
    assert.equal(applies, 0)
    const trace = actions.at(-1)!
    assert.equal(trace.action, 'RANGE')
    assert.equal(trace.phase, 'fill_max')
    assert.equal(trace.inputDispatched, true)
    assert.ok((trace.completedPhases as string[]).includes('fill_min'))
    assert.equal((trace.dispatchedPhases as string[]).includes('fill_max'), dispatchBeforeError)
    assert.deepEqual(trace.phaseErrors, [{ phase: 'fill_max', error: 'maximum fill interrupted' }])
  }
})

test('range Apply failure cannot be reported as success just because both fields match', async () => {
  const min = makeInput()
  const max = makeInput()
  const apply = makeOption('Apply', () => { throw new Error('Apply completion uncertain') })
  const { facade, actions } = facadeWith({ locator: () => min, getByRole: () => min, getByText: () => min })
  await assert.rejects((facade.setRange as (o: unknown) => Promise<unknown>)({ minField: min, maxField: max, min: 25, max: 200, apply }), /Apply completion uncertain/)
  const trace = actions.at(-1)!
  assert.equal(trace.phase, 'apply')
  assert.equal(trace.ok, false)
  assert.ok((trace.completedPhases as string[]).includes('fill_max'))
  assert.ok((trace.dispatchedPhases as string[]).includes('apply'))
  assert.ok(!(trace.completedPhases as string[]).includes('verify_min'))
})

test('range reporting distinguishes successful commit from URL postcondition failure', async () => {
  for (const verifyUrlParam of [undefined, 'price=25']) {
    const min = makeInput()
    const { facade, actions } = facadeWith({ locator: () => min, getByRole: () => min, getByText: () => min })
    const result = await (facade.setRange as (o: unknown) => Promise<Record<string, unknown>>)({ minField: min, min: 25, verifyUrlParam })
    assert.equal(result.ok, verifyUrlParam === undefined)
    assert.equal(result.code, verifyUrlParam === undefined ? 'committed' : 'commit_not_observed')
    assert.equal(result.phase, 'verify_commit')
    assert.deepEqual(result.completedPhases, ['resolve_min', 'focus_min', 'fill_min', 'commit_enter', 'commit_blur', 'verify_min'])
    assert.deepEqual(actions.at(-1)?.dispatchedPhases, ['focus_min', 'fill_min', 'commit_enter', 'commit_blur'])
  }
})

test('date fill that throws after dispatch does not silently escalate to another input action', async () => {
  const { field, setDate, actions } = dateFixture()
  field.state.readonly = null
  field.fill = async () => { noteBrowserInputDispatch('Input.insertText'); throw new Error('fill completion uncertain') }
  await assert.rejects(setDate(field, '2026-03-15', { dayName: '15' }), /fill completion uncertain/)
  assert.equal(field.state.clicks, 0)
  assert.equal(actions.at(-1)?.phase, 'fill_date')
  assert.deepEqual(actions.at(-1)?.dispatchedPhases, ['fill_date'])
})
