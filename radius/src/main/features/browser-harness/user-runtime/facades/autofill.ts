import type { Rectangle, WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { withTimeout } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_INPUT_TIMEOUT_MS } from '../constants.ts'
import {
  parseBrowserRunClickInput,
  parseBrowserRunDomNodeInput,
} from '../inputs.ts'
import {
  sendClickToWebContents,
  type BrowserRunCursorMove,
} from '../native-input.ts'

type AutofillKind = 'password' | 'address' | 'payment' | 'generated-password'
type FilledFieldKind = 'username' | 'password' | 'address' | 'payment'

type AutofillSuggestion = {
  id: string
  index: number
  kind: AutofillKind
  label: string | null
  sublabel: string | null
  locked?: boolean
}

type AutofillState = {
  visible: boolean
  anchor: Rectangle | null
  suggestions: AutofillSuggestion[]
}

type AutofillActionResult = {
  success: boolean
  reason?: string
  filledFields?: FilledFieldKind[]
}

type NativeAutofillWebContents = WebContents & {
  _autofillState?: () => unknown
  _autofillAccept?: (input: { id?: string; index?: number }) => unknown
  _autofillDismiss?: () => unknown
  _passwordsFillBestMatch?: (input: { submit?: boolean }) => unknown
}

export type BrowserRunAutofillFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
}

const AUTOFILL_KINDS = new Set<AutofillKind>([
  'password',
  'address',
  'payment',
  'generated-password',
])

const FILLED_FIELD_KINDS = new Set<FilledFieldKind>([
  'username',
  'password',
  'address',
  'payment',
])

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function optionalNodeId(input: unknown): string | null {
  const candidate = asRecord(input)
  const raw = typeof candidate.node_id === 'string'
    ? candidate.node_id
    : typeof candidate.nodeId === 'string'
      ? candidate.nodeId
      : ''
  const nodeId = raw.trim()
  return nodeId ? nodeId : null
}

function normalizeStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function normalizeState(value: unknown): AutofillState {
  const raw = asRecord(value)
  const rawAnchor = asRecord(raw.anchor)
  const anchor = typeof rawAnchor.x === 'number' &&
    typeof rawAnchor.y === 'number' &&
    typeof rawAnchor.width === 'number' &&
    typeof rawAnchor.height === 'number'
    ? {
        x: rawAnchor.x,
        y: rawAnchor.y,
        width: rawAnchor.width,
        height: rawAnchor.height,
      }
    : null

  const suggestions = Array.isArray(raw.suggestions)
    ? raw.suggestions.flatMap((item): AutofillSuggestion[] => {
        const suggestion = asRecord(item)
        const kind = suggestion.kind
        if (
          typeof suggestion.id !== 'string' ||
          typeof suggestion.index !== 'number' ||
          !Number.isInteger(suggestion.index) ||
          suggestion.index < 0 ||
          typeof kind !== 'string' ||
          !AUTOFILL_KINDS.has(kind as AutofillKind)
        ) {
          return []
        }
        return [{
          id: suggestion.id,
          index: suggestion.index,
          kind: kind as AutofillKind,
          label: kind === 'generated-password' ? null : normalizeStringOrNull(suggestion.label),
          sublabel: kind === 'generated-password' ? null : normalizeStringOrNull(suggestion.sublabel),
          ...(suggestion.locked === true ? { locked: true } : {}),
        }]
      })
    : []

  return {
    visible: raw.visible === true,
    anchor,
    suggestions,
  }
}

function normalizeActionResult(value: unknown): AutofillActionResult {
  const raw = asRecord(value)
  const result: AutofillActionResult = {
    success: raw.success === true,
  }
  if (typeof raw.reason === 'string' && raw.reason.length > 0) {
    result.reason = raw.reason
  }
  if (Array.isArray(raw.filledFields)) {
    const filledFields = raw.filledFields.filter((field): field is FilledFieldKind => (
      typeof field === 'string' && FILLED_FIELD_KINDS.has(field as FilledFieldKind)
    ))
    if (filledFields.length > 0) {
      result.filledFields = Array.from(new Set(filledFields))
    }
  }
  return result
}

function getNativeAutofillState(wc: WebContents): AutofillState {
  const native = wc as NativeAutofillWebContents
  return typeof native._autofillState === 'function'
    ? normalizeState(native._autofillState.call(wc))
    : { visible: false, anchor: null, suggestions: [] }
}

async function resolveNodeCenter(wc: WebContents, nodeId: string): Promise<{ x: number; y: number }> {
  const rect = await withTimeout(
    getBrowserPageSession(wc).resolveDomNodeRect(nodeId),
    BROWSER_RUN_INPUT_TIMEOUT_MS,
    'tab.autofill.trigger',
  ) as Rectangle | null
  if (!rect) throw new Error(`tab.autofill.trigger could not resolve visible node_id ${nodeId}.`)
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

async function pollAutofillState(wc: WebContents, timeoutMs = 500): Promise<AutofillState> {
  const deadline = Date.now() + timeoutMs
  let state = getNativeAutofillState(wc)
  while (!state.visible && Date.now() < deadline) {
    await delay(50)
    state = getNativeAutofillState(wc)
  }
  return state
}

export function createAutofillFacades(options: BrowserRunAutofillFacadeOptions): {
  autofill: Record<string, unknown>
  passwords: Record<string, unknown>
} {
  const { wc } = options
  const native = wc as NativeAutofillWebContents

  const autofill = {
    state: () => getNativeAutofillState(wc),
    trigger: async (input: unknown = {}) => {
      const nodeId = optionalNodeId(input)
      if (nodeId) {
        const { x, y } = await resolveNodeCenter(wc, nodeId)
        await withTimeout(
          sendClickToWebContents(
            wc,
            parseBrowserRunClickInput({ x, y }),
            options.cursor?.move,
            'autofill_trigger',
          ),
          BROWSER_RUN_INPUT_TIMEOUT_MS,
          'tab.autofill.trigger',
        )
      }

      const state = await pollAutofillState(wc)
      return state.visible
        ? { shown: true }
        : { shown: false, reason: 'no_suggestions' }
    },
    accept: (input: unknown = {}) => {
      const candidate = asRecord(input)
      const id = typeof candidate.id === 'string' && candidate.id.trim()
        ? candidate.id.trim()
        : undefined
      const index = typeof candidate.index === 'number' &&
        Number.isInteger(candidate.index) &&
        candidate.index >= 0
        ? candidate.index
        : undefined
      if (!id && index === undefined) {
        throw new Error('tab.autofill.accept expects an opaque id or suggestion index.')
      }
      if (typeof native._autofillAccept !== 'function') {
        return { success: false, reason: 'no_suggestions' }
      }
      return normalizeActionResult(native._autofillAccept.call(wc, {
        ...(id ? { id } : {}),
        ...(index === undefined ? {} : { index }),
      }))
    },
    dismiss: () => {
      if (typeof native._autofillDismiss !== 'function') {
        return { success: true }
      }
      return normalizeActionResult(native._autofillDismiss.call(wc))
    },
  }

  const passwords = {
    fillBestMatch: async (input: unknown = {}) => {
      const nodeId = optionalNodeId(input)
      if (nodeId) {
        parseBrowserRunDomNodeInput(input, 'tab.passwords.fillBestMatch')
        await autofill.trigger({ node_id: nodeId })
      }
      if (typeof native._passwordsFillBestMatch !== 'function') {
        return { success: false, reason: 'no_suggestions' }
      }
      const candidate = asRecord(input)
      return normalizeActionResult(native._passwordsFillBestMatch.call(wc, {
        submit: candidate.submit === true,
      }))
    },
  }

  return { autofill, passwords }
}
