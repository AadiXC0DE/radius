/**
 * Partial-cell wording for failed browser_run envelopes.
 *
 * A cell is all-or-nothing: one thrown read fails the envelope even when the
 * mutating action before it landed. Models read that as "the click failed" and
 * repeat it (Carvana "Show 2 More" → innerText on the consumed button; Dillards
 * add-to-bag → read of a link mid-replacement). The envelope keeps `ok:false`
 * (judges and traces depend on it) but its text now leads with what completed
 * and must not be repeated, and names the consumed-control case explicitly.
 */

export type PartialCellOperation = {
  method: string
  status: 'pending' | 'returned' | 'threw'
  error?: string
  args?: { value?: unknown }
}

export type PartialCellSummary = {
  /** Sentence(s) to prefix the envelope error with. */
  message: string
  /** Human-readable completed mutating operations, in order. */
  completedActions: string[]
  /** Set when the failing read targeted the control a completed click acted on. */
  consumedTarget?: string
}

const MUTATING_VERBS = new Set([
  'click', 'dblclick', 'fill', 'clear', 'replaceText', 'type', 'press', 'pressSequentially', 'check', 'uncheck', 'setChecked',
  'selectOption', 'hover', 'dragAndDrop', 'setCombobox', 'setDate', 'setRange', 'goto', 'goBack', 'goForward', 'reload', 'focus',
  'dismissConsent',
])
const READ_VERBS = new Set([
  'innerText', 'textContent', 'innerHTML', 'getAttribute', 'inputValue', 'textSnapshot', 'allInnerTexts', 'allTextContents',
  'count', 'all', 'boundingBox', 'isVisible', 'isHidden', 'isChecked', 'isEnabled', 'isDisabled', 'isEditable', 'isFocused',
  'isInViewport', 'occlusion', 'ariaSnapshot', 'ariaRole', 'computedStyle', 'selectedValues', 'evaluate', 'evaluateAll', 'scrollIntoViewIfNeeded',
  'waitFor', 'first', 'last', 'nth',
])

/** Final segment of a method path without its call suffix: `a.b(["x"]).click` → `click`. */
function verbOf(method: string): string {
  const stripped = method.replace(/\([^)]*\)$/, '')
  const index = stripped.lastIndexOf('.')
  return index >= 0 ? stripped.slice(index + 1) : stripped
}

/** Method path minus the verb, i.e. the locator/target the verb acted on. */
function targetOf(operation: PartialCellOperation): string {
  const method = operation.method
  const verb = verbOf(method)
  // tab.ax.<verb>(ref): the ref is the target.
  if (/(^|\.)ax\.[a-zA-Z]+$/.test(method)) {
    const value = operation.args?.value
    const first = Array.isArray(value) ? value[0] : undefined
    return typeof first === 'string' || typeof first === 'number' ? `ref ${first}` : method
  }
  const index = method.lastIndexOf(`.${verb}`)
  return index > 0 ? method.slice(0, index) : method
}

function describeOperation(operation: PartialCellOperation): string {
  const verb = verbOf(operation.method)
  const target = targetOf(operation)
  return target === operation.method ? verb : `${verb} on ${target}`
}

/**
 * Summarise a failed cell whose earlier mutating operations completed. Returns
 * null when nothing mutating completed (the failure text already says it all).
 */
export function isCompletedPartialAction(operation: PartialCellOperation): boolean {
  return operation.status === 'returned' && MUTATING_VERBS.has(verbOf(operation.method))
}

export function describePartialCell(operations: PartialCellOperation[], failure: string, completedCount?: number): PartialCellSummary | null {
  const completed = operations.filter(isCompletedPartialAction)
  if (!completed.length) return null
  const thrown = [...operations].reverse().find((operation) => operation.status === 'threw')
  const completedActions = completed.map(describeOperation)
  const listed = completedActions.slice(0, 4).join('; ') + (completedActions.length > 4 ? `; +${completedActions.length - 4} more` : '')
  const total = completedCount ?? completed.length
  const head = `Partial cell: ${total} action${total === 1 ? '' : 's'} completed before the failure and must NOT be repeated (${total > completed.length ? 'recent: ' : ''}${listed}).`
  if (!thrown) return { message: head, completedActions }
  const thrownVerb = verbOf(thrown.method)
  if (READ_VERBS.has(thrownVerb)) {
    const thrownTarget = targetOf(thrown)
    const consumer = completed.find((operation) => ['click', 'dblclick', 'press', 'selectOption', 'check', 'uncheck'].includes(verbOf(operation.method)) && targetOf(operation) === thrownTarget)
    if (consumer) {
      return {
        message: `${head} Only a read failed, and it targeted the same control the ${verbOf(consumer.method)} acted on: that action removed or replaced it (controls like "Show more" / "Add to bag" consume themselves). Read the container or the new content instead, or call tab.ax.get() — do not click again.`,
        completedActions,
        consumedTarget: thrownTarget,
      }
    }
    return {
      message: `${head} Only a read (${thrownVerb}) failed after them — the page likely changed under the read. Re-observe with tab.ax.get() and read from the new tree; do not redo the actions.`,
      completedActions,
    }
  }
  if (/timed out|Pending input|canceled/i.test(failure) && !MUTATING_VERBS.has(thrownVerb)) return { message: head, completedActions }
  return {
    message: `${head} The failing step was ${describeOperation(thrown)}; retry only that step after re-observing.`,
    completedActions,
  }
}
