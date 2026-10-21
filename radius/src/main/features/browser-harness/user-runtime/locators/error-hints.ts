/**
 * Pure formatters that turn the engine's structured failure metadata
 * (`hitTarget` for obstructed clicks, `candidates` for no-matches) into the
 * actionable recovery hint appended to a thrown locator error. Kept separate
 * from the locator facade so the string logic is unit-testable in isolation.
 */

/**
 * When a click is rejected because an overlay intercepts the point, the engine
 * attaches a `hitTarget` describing the covering element and, when found, a
 * close control. Fold that into the thrown error so the model dismisses the
 * overlay in one step instead of retrying the blocked target with a different
 * action (the most common obstruction anti-pattern observed in evals).
 */
export function obstructionHint(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const hitTarget = value as {
    cssPath?: unknown
    role?: unknown
    recovery?: { kind?: unknown; cssPath?: unknown; elementHtml?: unknown } | null
  }
  const recovery = hitTarget.recovery as { kind?: unknown; cssPath?: unknown; elementHtml?: unknown; frameSrc?: unknown } | null | undefined
  const recoveryPath = recovery && typeof recovery.cssPath === 'string' ? recovery.cssPath : ''
  const recoveryHtml = recovery && typeof recovery.elementHtml === 'string' ? ` (${recovery.elementHtml})` : ''
  if (recovery?.kind === 'frame' && recoveryPath) {
    const src = typeof recovery.frameSrc === 'string' && recovery.frameSrc ? ` from ${recovery.frameSrc}` : ''
    return `An iframe${src} is laid over the target${recoveryHtml}. Its controls live inside it: act through tab.playwright.frameLocator(${JSON.stringify(recoveryPath)}) (e.g. .getByRole('button', { name }) then .click()), or close the widget with its own Close control. Clicking the page underneath will keep failing.`
  }
  if (recovery?.kind === 'dismiss' && recoveryPath) {
    return `An overlay is covering the target. Clear it first: locator(${JSON.stringify(recoveryPath)}).click()${recoveryHtml}, then retry the original action. Do not reissue the same target with a different action.`
  }
  if (recovery?.kind === 'clickThrough' && recoveryPath) {
    return `The click lands on locator(${JSON.stringify(recoveryPath)})${recoveryHtml}, which sits over the target as its visual layer — click that element directly, or retry with { force: true }. Keyboard input requires a visible, enabled, focusable control and does not dismiss a real modal.`
  }
  // 'force' (or unknown): an overlay/cover with no actionable handle.
  if (typeof hitTarget.cssPath === 'string') {
    const role = typeof hitTarget.role === 'string' && hitTarget.role ? ` [role=${hitTarget.role}]` : ''
    return `The click is intercepted by locator(${JSON.stringify(hitTarget.cssPath)})${role}; dismiss/close that overlay, or retry with { force: true } to click through. Keyboard input requires a visible, enabled, focusable control and does not dismiss a real modal.`
  }
  return null
}

/**
 * When the target is hidden because it sits in a collapsed container, the
 * engine attaches `hiddenTarget` with the control that reveals it. Fold that
 * into the error so the model opens the parent instead of polling the hidden
 * element (the hidden-target anti-pattern observed in evals: 5 s waits on
 * menu items, filter checkboxes and search boxes behind a toggle).
 */
export function hiddenHint(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const recovery = (value as { recovery?: { kind?: unknown; cssPath?: unknown; elementHtml?: unknown } | null }).recovery
  if (!recovery || recovery.kind !== 'expand' || typeof recovery.cssPath !== 'string' || !recovery.cssPath) return null
  const html = typeof recovery.elementHtml === 'string' && recovery.elementHtml ? ` (${recovery.elementHtml})` : ''
  return `The target is hidden inside a collapsed container. Open it first: locator(${JSON.stringify(recovery.cssPath)}).click()${html}, then retry the original action.`
}

/**
 * When a locator matches nothing, the engine attaches `candidates`: the closest
 * visible interactive elements by role/name. Fold them into the error so the
 * model retargets an element that actually exists instead of re-guessing the
 * same locator (the no-match anti-pattern observed in evals).
 */
export function candidateHint(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const items = value.slice(0, 5).map((entry) => {
    const candidate = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
    const cssPath = typeof candidate.cssPath === 'string' ? candidate.cssPath : ''
    const ref = typeof candidate.ref === 'string' && /^e\d+$/.test(candidate.ref) ? candidate.ref : ''
    if (!cssPath && !ref) return null
    const role = typeof candidate.role === 'string' && candidate.role ? candidate.role : ''
    const name = typeof candidate.name === 'string' && candidate.name ? ` "${candidate.name}"` : ''
    // Ref first: it is the handle the model already acts on (tab.ax.click("e163")).
    // The CSS path stays as the fallback for nodes the tree has not shown.
    if (ref) return `${role || 'element'}${name} [ref=${ref}]`
    return `locator(${JSON.stringify(cssPath)})${role ? ` [${role}]` : ''}${name}`
  }).filter((item): item is string => item !== null)
  if (!items.length) return null
  const hasRef = items.some((item) => /\[ref=e\d+\]/.test(item))
  return `Nothing matched. Nearby visible candidates: ${items.join('; ')}. ${hasRef ? 'Act on a ref with tab.ax.click/fill(ref), or retarget one of these' : 'Retarget one of these, or call browser_observe to see current controls'} — do not reissue the same locator.`
}

/**
 * Structured no-match detail the engine attaches alongside `candidates`:
 * matches that exist but are hidden from the accessibility tree, an index past
 * the end of the current match list, and the role/name the locator wanted with
 * how many same-role elements are visible. Each case gets its own sentence so
 * the model knows whether to force, re-enumerate, or re-read the tree.
 */
export function noMatchHint(candidates: unknown, noMatch: unknown): string | null {
  const detail = noMatch && typeof noMatch === 'object' ? noMatch as Record<string, unknown> : null
  const parts: string[] = []
  const indexRange = detail?.indexRange && typeof detail.indexRange === 'object' ? detail.indexRange as { index?: unknown; count?: unknown } : null
  if (indexRange && typeof indexRange.index === 'number' && typeof indexRange.count === 'number') {
    const range = indexRange.count > 0 ? `valid indexes 0..${indexRange.count - 1}` : 'no matches at all'
    parts.push(`Index ${indexRange.index} is out of range: the locator matches ${indexRange.count} element(s) now (${range}). Enumerations (.all()/.count()) do not survive re-renders or later cells — re-enumerate in this cell or act on a [ref=eN] from tab.ax.get().`)
  }
  const hidden = detail?.hidden && typeof detail.hidden === 'object' ? detail.hidden as { count?: unknown; under?: unknown; cssPath?: unknown } : null
  if (hidden && typeof hidden.count === 'number' && hidden.count > 0) {
    const under = typeof hidden.under === 'string' && hidden.under ? ` under ${hidden.under}` : ''
    const path = typeof hidden.cssPath === 'string' && hidden.cssPath ? `locator(${JSON.stringify(hidden.cssPath)})` : 'the matching element'
    parts.push(`${hidden.count} match(es) exist but are hidden from the accessibility tree${under} (aria-hidden or display:none), so getByRole/getByText skip them by design. If it is visibly on screen, click it via ${path}.click({ force: true }) or wait for it to be revealed; otherwise open the container that shows it.`)
  }
  const candidateText = candidateHint(candidates)
  if (candidateText) {
    parts.push(candidateText)
  } else if (detail && typeof detail.wantedText === 'string' && detail.wantedText) {
    const role = typeof detail.wantedRole === 'string' && detail.wantedRole ? detail.wantedRole : 'element'
    const count = typeof detail.visibleRoleCount === 'number' ? ` (${detail.visibleRoleCount} visible ${role}${detail.visibleRoleCount === 1 ? '' : 's'} on the page)` : ''
    parts.push(`Nothing matched and no visible ${role} resembles "${detail.wantedText}"${count}. That text is not an accessible name on this page — inventories' innerText and the tree's quoted names can differ. Read the current tree with tab.ax.get() and act on a [ref=eN]; do not reissue the same locator.`)
  }
  return parts.length ? parts.join(' ') : null
}
