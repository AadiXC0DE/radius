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
    return `The click lands on locator(${JSON.stringify(recoveryPath)})${recoveryHtml}, which sits over the target as its visual layer — click that element directly, or retry with { force: true }. Switching click→press on the same target will not help.`
  }
  // 'force' (or unknown): an overlay/cover with no actionable handle.
  if (typeof hitTarget.cssPath === 'string') {
    const role = typeof hitTarget.role === 'string' && hitTarget.role ? ` [role=${hitTarget.role}]` : ''
    return `The click is intercepted by locator(${JSON.stringify(hitTarget.cssPath)})${role}; dismiss/close that overlay, or retry with { force: true } to click through. Switching click→press on the same target will not help.`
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
    if (!cssPath) return null
    const role = typeof candidate.role === 'string' && candidate.role ? ` [${candidate.role}]` : ''
    const name = typeof candidate.name === 'string' && candidate.name ? ` "${candidate.name}"` : ''
    return `locator(${JSON.stringify(cssPath)})${role}${name}`
  }).filter((item): item is string => item !== null)
  if (!items.length) return null
  return `Nothing matched. Nearby visible candidates: ${items.join('; ')}. Retarget one of these, or call browser_observe to see current controls — do not reissue the same locator.`
}
