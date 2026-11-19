import type { Rectangle, WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { withTimeout } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_INPUT_TIMEOUT_MS } from '../constants.ts'
import { parseBrowserRunClickInput } from '../inputs.ts'
import {
  sendClickToWebContents,
  type BrowserRunCursorMove,
} from '../native-input.ts'

type AutofillKind = 'address' | 'payment'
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
  _autofillDismiss?: () => unknown
}

type CredentialApiUnavailableResult = {
  success: false
  reason: 'credential_api_unavailable'
}

// P5 is default-off until native actor/target grants and readback protections
// are audited. This semantic API gate is not a sandbox for other agent tools.
// No environment flag, unlocked vault, or caller-supplied approval enables it.
function credentialApiUnavailable(): CredentialApiUnavailableResult {
  return { success: false, reason: 'credential_api_unavailable' }
}

export type BrowserRunAutofillFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
}

const AUTOFILL_KINDS = new Set<AutofillKind>([
  'address',
  'payment',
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
        // Do not expose even opaque credential IDs, account labels, or lock
        // metadata before authorization. Unknown kinds also fail closed.
        if (typeof kind !== 'string' || !AUTOFILL_KINDS.has(kind as AutofillKind)) {
          return []
        }
        if (
          typeof suggestion.id !== 'string' ||
          typeof suggestion.index !== 'number' ||
          !Number.isInteger(suggestion.index) ||
          suggestion.index < 0
        ) {
          return []
        }
        return [{
          id: suggestion.id,
          index: suggestion.index,
          kind: kind as AutofillKind,
          label: normalizeStringOrNull(suggestion.label),
          sublabel: normalizeStringOrNull(suggestion.sublabel),
          ...(suggestion.locked === true ? { locked: true } : {}),
        }]
      })
    : []

  return {
    visible: suggestions.length > 0 && raw.visible === true,
    anchor: suggestions.length > 0 ? anchor : null,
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
    // A popup can change between state() and acceptance. Client-side filtering
    // cannot make even an address ID/index safe; disable all semantic accept
    // until native revision-bound selection and authorization are available.
    accept: (_input: unknown = {}): CredentialApiUnavailableResult => credentialApiUnavailable(),
    dismiss: () => {
      if (typeof native._autofillDismiss !== 'function') {
        return { success: true }
      }
      return normalizeActionResult(native._autofillDismiss.call(wc))
    },
  }

  const passwords = {
    // Keep the compatibility response async, but deny before reading input,
    // resolving/focusing/clicking a node, native fill, or submission.
    fillBestMatch: async (_input: unknown = {}): Promise<CredentialApiUnavailableResult> => credentialApiUnavailable(),
  }

  return { autofill, passwords }
}
