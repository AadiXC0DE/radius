/**
 * Warm newtab surface protocol — Cmd+T's primary path.
 *
 * The shell renderer keeps ONE hidden, detached, already-navigated chat
 * surface per window (the singleton "warm surface"). The main-process Cmd+T
 * handler hands the first press of a burst to the renderer, which adopts the
 * warm surface via the fork's `webContents.promoteDetachedTab` after a
 * reset-identity handshake with the page:
 *
 *   main --[WARM_NEWTAB_ADOPT_REQUEST_CHANNEL]--> shell renderer
 *   shell --('newtab:adopt' {adoptId})--> hidden chat page
 *   page: reset composer/conversation/scroll synchronously, then
 *   page --('newtab:adopt-ack' {adoptId})--> shell
 *   shell: promote + attach + activate + focus editor,
 *   shell --('newtab:adopt-commit' {adoptId, browserTabId})--> page
 *   page: re-announce chat:command {type:'ready'} so the freshly installed
 *   chat bridge delivers identity/snapshot, then focus the editor.
 *
 * Ack timeout (~100ms) or any failure falls back to the existing
 * immediate-load newtab create (boot-shell cold path) — never a worse UX
 * than before. The renderer reports warm-surface availability to main over
 * WARM_NEWTAB_AVAILABILITY_CHANNEL so main can decide synchronously.
 */

/** Renderer -> main: warm surface availability for the sending window. */
export const WARM_NEWTAB_AVAILABILITY_CHANNEL = 'browser-shell:warm-newtab:availability'

/** Main -> shell renderer: adopt the warm surface for the first Cmd+T press. */
export const WARM_NEWTAB_ADOPT_REQUEST_CHANNEL = 'browser-shell:warm-newtab:adopt-request'

/**
 * Renderer -> main: the adopt request was handled ('adopted' or renderer-side
 * 'fallback' create). Main arms a safety timer per request — if no result
 * lands (renderer reloading/hung), it creates the tab natively so Cmd+T can
 * never be swallowed.
 */
export const WARM_NEWTAB_ADOPT_RESULT_CHANNEL = 'browser-shell:warm-newtab:adopt-result'

/** Main -> shell renderer: a Cmd+T burst now owns the interaction window. */
export const WARM_NEWTAB_BURST_STARTED_CHANNEL = 'browser-shell:warm-newtab:burst-started'

/** Main -> shell renderer: the native repeat-tab burst no longer owns the UI thread. */
export const WARM_NEWTAB_BURST_SETTLED_CHANNEL = 'browser-shell:warm-newtab:burst-settled'

/** Main-side safety net for a handed-off press (adopt ack budget + margin). */
export const WARM_NEWTAB_ADOPT_REQUEST_FALLBACK_TIMEOUT_MS = 450

/** Shell -> chat page: reset state + rebind identity before adoption. */
export const WARM_NEWTAB_PAGE_ADOPT_CHANNEL = 'newtab:adopt'

/** Chat page -> shell: reset applied, safe to present. */
export const WARM_NEWTAB_PAGE_ADOPT_ACK_CHANNEL = 'newtab:adopt-ack'

/** Shell -> chat page: adoption committed; re-announce ready + take focus. */
export const WARM_NEWTAB_PAGE_ADOPT_COMMIT_CHANNEL = 'newtab:adopt-commit'

/**
 * Set to '1' to disable the warm surface keeper and the main-process adopt
 * handoff entirely
 * (Cmd+T then always uses the immediate-load + boot-shell path).
 */
export const WARM_NEWTAB_SURFACE_DISABLE_ENV = 'SOL_DISABLE_WARM_NEWTAB_SURFACE'

/** Handshake budget: past this the shell falls back to the cold path. */
export const WARM_NEWTAB_ADOPT_ACK_TIMEOUT_MS = 100

export interface WarmNewtabAvailabilityPayload {
  ready: boolean
  presentationSeed?: NewtabPresentationSeed
}

export interface WarmNewtabAdoptRequestPayload {
  requestId: string
}

export interface WarmNewtabAdoptResultPayload {
  requestId: string
  outcome: 'accepted' | 'adopted' | 'fallback'
}

export interface WarmNewtabBurstStartedPayload {
  requestId: string
}

export interface WarmNewtabBurstSettledPayload {
  requestId: string
}

export interface WarmNewtabPageAdoptPayload {
  adoptId: string
}

export interface WarmNewtabPageAdoptAckPayload {
  adoptId: string
}

export interface WarmNewtabPageAdoptCommitPayload {
  adoptId: string
  browserTabId: number
}

export function isWarmNewtabSurfaceDisabled(
  env?: Record<string, string | undefined>,
): boolean {
  const resolved = env ?? (typeof process !== 'undefined' ? process.env : undefined)
  return resolved?.[WARM_NEWTAB_SURFACE_DISABLE_ENV] === '1'
}
import type { NewtabPresentationSeed } from '@shared/internal-pages/newtab-presentation-seed'
