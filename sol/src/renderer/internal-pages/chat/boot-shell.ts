/**
 * Plain-DOM first-paint shell for the chat surface (the Sol newtab).
 *
 * Rendered by `boot.tsx` before the React chat app chunk has even started
 * parsing. It reproduces — with the exact same class names, so the swap is
 * pixel-stable — the app's own first frame:
 *
 *   - `ChatPageShell` canvas + glow blobs   (packages/chat-ui/src/shells/ChatPageShell.tsx)
 *   - `ChatSurfaceLayout` fullscreen frame  (features/chat/components/chat-surface-layout.tsx)
 *   - the start-screen Sol logo             (main.tsx `startScreenContent`)
 *   - the composer card + toolbar replicas  (packages/chat-ui/src/composer/ChatInput.tsx:
 *     plus button, model pill, effort indicator, ⌘E focus hint, send button)
 *   - the "Work in a project" control row   (main.tsx `startComposerProjectControls`)
 *
 * The default-browser prompt is deliberately NOT rendered: the app only shows
 * it after the async `newtab:default-browser-status` message confirms it
 * should, so the settled first frame never contains it.
 *
 * The composer's editor slot is a real `<textarea>` that owns focus and
 * buffers keystrokes into `./prelaunch-composer` until the TipTap editor
 * mounts and adopts them. Everything else is inert until hydration — the
 * same as today, where no UI exists at all until the full bundle parses.
 *
 * No React on purpose: this file plus `prelaunch-composer.ts` and the boot
 * entry are the entire critical JS chunk (~a few KB instead of ~3.7 MB).
 *
 * If the source components' class strings change, update the copies here —
 * a mismatch degrades gracefully to a brief visual settle at handoff.
 */

import {
  markPrelaunchComposerSubmitRequested,
  onPrelaunchBootShellDismiss,
  registerPrelaunchComposerTextarea,
  setPrelaunchComposerComposing,
} from './prelaunch-composer'
import type { NewtabPresentationSeed } from '@shared/internal-pages/newtab-presentation-seed'

const BOOT_SHELL_ELEMENT_ID = 'sol-chat-boot-shell'

// Mirrors DEFAULT_INTERNAL_CHAT_ACCENT in main.tsx: the app's first frame
// always uses this accent (profiles:updated retints it later), so the boot
// shell must too for a seamless swap.
const DEFAULT_INTERNAL_CHAT_ACCENT = '#8ddfba'

// Mirrors the ChatInput default placeholder (packages/chat-ui/src/composer/ChatInput.tsx).
const COMPOSER_PLACEHOLDER = 'Plan, @ for context, / for skills, ...'

// Mirrors `focusHint` in main.tsx (composerController.focusHint). Shown while
// the composer is empty and the guest document does not own keyboard focus —
// the same condition ChatInput uses (its editor-focus event only fires once
// the document has focus, and Cmd+T focuses the address bar in the chrome).
const COMPOSER_FOCUS_HINT = '⌘E to focus'

// Static replicas of the settled composer toolbar's runtime controls
// (ModelSelector pill + thinking-level indicator in ChatInput.tsx). The
// labels mirror the default runtime selection (Opus / Extra High); if the
// user's persisted selection differs the swap is text-only — geometry is
// identical.
const MODEL_SELECTOR_LABEL = 'Opus'
const EFFORT_LEVEL_LABEL = 'Extra High'
const EFFORT_TOTAL_BARS = 4

// Mirrors BASE_HEIGHT_PX in packages/chat-ui/src/composer/TipTapEditor.tsx.
const COMPOSER_BASE_HEIGHT_PX = 32
const COMPOSER_MAX_HEIGHT_PX = 208

// Mirrors the TipTapEditor default className (packages/chat-ui/src/composer/TipTapEditor.tsx),
// plus `block` because a raw textarea is inline-block by default.
const COMPOSER_EDITOR_CLASS =
  'app-selection-surface chat-input-scroll block w-full bg-transparent px-1 py-2.5 text-[15px] '
  + 'text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100 '
  + 'dark:placeholder:text-neutral-500 resize-none overflow-y-auto'

// Mirrors the non-minimal containerClasses in ChatInput.tsx.
const COMPOSER_CARD_CLASS =
  'relative z-30 mt-0 w-full self-start transition-colors rounded-2xl border '
  + 'border-[var(--chat-input-border)] bg-[var(--chat-input-bg)] px-3 pt-1 pb-2 '
  + 'shadow-[var(--chat-input-shadow)] transition-all duration-150'

// Mirrors buildChatSurfaceAccentStyle in features/chat/components/chat-surface.helpers.ts
// (imported here as a literal copy: the helpers module drags the runtime-provider
// graph, which must stay out of the boot chunk).
function accentStyleVars(accent: string): Array<[string, string]> {
  return [
    ['--chat-input-send-bg', accent],
    ['--chat-input-send-bg-hover', accent],
    ['--chat-user-bubble-bg', 'color-mix(in srgb, var(--chat-input-send-bg) 24%, var(--chat-canvas, #ffffff))'],
    ['--chat-user-bubble-text', 'var(--theme-fg-primary)'],
    ['--chat-inline-bubble-read-bg', 'var(--chat-user-bubble-bg)'],
    ['--chat-inline-bubble-read-text', 'var(--chat-user-bubble-text)'],
    ['--chat-page-glow-primary-start', `color-mix(in srgb, ${accent} 4%, transparent)`],
    ['--chat-page-glow-primary-mid', `color-mix(in srgb, ${accent} 1%, transparent)`],
    ['--chat-page-glow-secondary-start', `color-mix(in srgb, ${accent} 5%, transparent)`],
    ['--chat-page-glow-secondary-mid', `color-mix(in srgb, ${accent} 1%, transparent)`],
    ['--chat-page-glow-primary-start-dark', 'transparent'],
    ['--chat-page-glow-primary-mid-dark', 'transparent'],
    ['--chat-page-glow-secondary-start-dark', 'transparent'],
    ['--chat-page-glow-secondary-mid-dark', 'transparent'],
  ]
}

// Inline copies of the icons the app's first frame shows (lucide-react
// renders equivalent SVG markup at runtime).
function lucideSvg(paths: string, size: number, strokeWidth: number, extraClass = ''): string {
  return (
    `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" `
    + `stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`
    + (extraClass ? ` class="${extraClass}"` : '')
    + `>${paths}</svg>`
  )
}

const PLUS_ICON = lucideSvg('<path d="M5 12h14"/><path d="M12 5v14"/>', 16, 2, 'size-4')
const ARROW_UP_ICON = lucideSvg('<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>', 20, 2.5, 'size-5')
const FOLDER_PLUS_ICON = lucideSvg(
  '<path d="M12 10v6"/><path d="M9 13h6"/>'
  + '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  14,
  1.8,
)
const CHEVRON_DOWN_ICON = lucideSvg('<path d="m6 9 6 6 6-6"/>', 14, 1.8)
// ModelSelector trigger chevron (size-3, default lucide stroke).
const CHEVRON_DOWN_SMALL_ICON = lucideSvg(
  '<path d="m6 9 6 6 6-6"/>',
  12,
  2,
  'size-3 flex-shrink-0 text-neutral-400 dark:text-neutral-500',
)

// The Sol logo mark (copy of internal-pages/shared/SolLogoMark.tsx).
const SOL_LOGO_MARK_SVG =
  '<svg aria-hidden="true" class="internal-chat-start-logo" width="313" height="292" viewBox="0 0 313 292" fill="none" xmlns="http://www.w3.org/2000/svg">'
  + '<path d="M156.219 22.6675C97.9653 22.658 50.5874 28.4374 50.4072 33.6906C50.2318 38.9911 97.6144 42.0681 156.219 42.106C214.829 42.0728 262.211 38.9959 262.031 33.6906C261.851 28.4327 214.468 22.658 156.219 22.6675Z" fill="currentColor"/>'
  + '<path d="M156.22 6.94726e-06C126.114 -0.00473416 101.668 2.41797 101.616 4.81697C101.564 7.2302 126.014 8.74261 156.22 8.74735C186.425 8.73786 210.875 7.22545 210.823 4.81697C210.771 2.41797 186.321 -0.00473416 156.22 6.94726e-06Z" fill="currentColor"/>'
  + '<path d="M156.219 282.992C126.014 283.001 101.564 284.513 101.616 286.927C101.668 289.321 126.118 291.744 156.219 291.739C186.325 291.744 210.77 289.321 210.823 286.927C210.875 284.513 186.43 283.001 156.219 282.992ZM156.219 249.633C97.6097 249.671 50.2318 252.748 50.4072 258.049C50.5874 263.307 97.97 269.081 156.219 269.072C214.473 269.081 261.856 263.307 262.031 258.049C262.211 252.748 214.829 249.671 156.219 249.633Z" fill="currentColor"/>'
  + '<path d="M262.292 158.922C261.728 158.983 261.728 159.799 262.292 159.865C290.222 163.009 307.522 167.38 307.475 172.244C307.399 178.374 279.692 184.249 237.937 187.7C237.359 187.748 237.354 188.596 237.937 188.644C273.012 191.673 295.774 196.661 295.646 202.587C295.475 209.993 259.504 217.285 208.661 220.385C208.059 220.423 208.073 221.31 208.675 221.334C252.009 222.813 282.029 226.151 281.892 230.768C281.698 237.036 225.425 243.816 156.229 243.811C87.0372 243.816 30.7603 237.036 30.5659 230.768C30.4284 226.151 60.4491 222.818 103.783 221.334C104.385 221.315 104.399 220.423 103.797 220.385C52.9487 217.289 16.9826 209.998 16.812 202.587C16.684 196.666 39.446 191.678 74.5207 188.644C75.0991 188.592 75.0944 187.748 74.5207 187.7C32.7658 184.249 5.05876 178.374 4.98765 172.244C4.93549 167.38 22.2358 163.013 50.1704 159.87C50.7346 159.808 50.7346 158.988 50.1704 158.926C19.3247 155.598 0.00474111 150.9 0 145.865C0 140.834 19.3058 136.141 50.1277 132.812C50.6919 132.751 50.6919 131.935 50.1277 131.869C22.2216 128.73 4.93549 124.359 4.98765 119.499C5.05876 113.364 32.7753 107.49 74.5492 104.043C75.1276 103.996 75.1323 103.147 74.5492 103.1C39.4602 100.07 16.684 95.0827 16.8167 89.1563C16.9874 81.7507 52.9629 74.4589 103.816 71.3582C104.418 71.3203 104.404 70.4337 103.802 70.41C60.4633 68.9307 30.4332 65.5977 30.5707 60.9799C30.765 54.7074 87.042 47.9324 156.234 47.9324C225.425 47.9324 281.702 54.7074 281.897 60.9799C282.034 65.5977 252.004 68.9307 208.666 70.41C208.063 70.4289 208.049 71.3203 208.651 71.3582C259.504 74.4589 295.48 81.7459 295.651 89.1563C295.779 95.0827 273.007 100.07 237.918 103.1C237.34 103.152 237.345 103.996 237.918 104.043C279.687 107.49 307.404 113.364 307.484 119.499C307.532 124.359 290.251 128.726 262.344 131.869C261.78 131.931 261.78 132.751 262.344 132.812C293.166 136.141 312.463 140.834 312.467 145.865C312.467 150.9 293.147 155.598 262.302 158.922H262.292Z" fill="currentColor"/>'
  + '</svg>'

// Static replica of ThinkingLevelIndicatorIcon (ChatInput.tsx): 4 bars,
// heights 5/8/11/14px, filled bars use the accent send background.
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function effortIndicatorIconMarkup(filledBars: number): string {
  let bars = ''
  for (let index = 0; index < EFFORT_TOTAL_BARS; index += 1) {
    const filled = index < Math.max(0, Math.min(EFFORT_TOTAL_BARS, filledBars))
    bars +=
      `<span class="w-[3px] rounded-full transition-[background-color,opacity] duration-150 ease-out ${
        filled ? 'bg-[var(--chat-input-send-bg)] opacity-100' : 'bg-[var(--chat-toolbar-icon)] opacity-25'
      }" style="height:${5 + index * 3}px"></span>`
  }
  return `<span aria-hidden="true" class="inline-flex h-4 w-[22px] items-end justify-center gap-[2px]">${bars}</span>`
}

// Static replica of the closed ModelSelector trigger (ModelSelector.tsx,
// grouped-picker presentation: plain model label + chevron).
function modelSelectorMarkup(label: string): string {
  const safeLabel = escapeHtml(label)
  return (
    `<div class="min-w-0 shrink-0"><div class="group relative min-w-0">`
    + `<button type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Select model" `
    + `class="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full px-2 text-[13px] font-normal leading-[18px] transition-colors focus-visible:outline-none hover:bg-[var(--chat-surface-muted)] dark:hover:bg-neutral-800">`
    + `<span class="truncate text-neutral-800 dark:text-neutral-100">${safeLabel}</span>`
    + CHEVRON_DOWN_SMALL_ICON
    + `</button></div></div>`
  )
}

// Static replica of the RuntimeOptionSelector effort indicator
// (presentation="indicator" interaction="cycle" in ChatInput.tsx). The label
// renders plainly (no `-enter` animation class): the boot shell is a settled
// still frame.
function effortIndicatorMarkup(label: string, bars: number): string {
  const safeLabel = escapeHtml(label)
  return (
    `<div class="group relative shrink-0">`
    + `<button type="button" aria-label="Adjust thinking level: ${safeLabel}" style="background-color:transparent" `
    + `class="inline-flex max-w-full min-w-0 items-center font-normal transition-colors focus-visible:outline-none h-8 gap-2 rounded-none bg-transparent px-1 text-[13px] leading-[18px] text-[var(--chat-toolbar-icon)] hover:bg-transparent hover:text-[var(--chat-toolbar-icon-hover)] active:bg-transparent focus:bg-transparent focus-visible:bg-transparent dark:hover:bg-transparent dark:active:bg-transparent">`
    + `<span class="inline-flex min-w-0 items-center gap-2">`
    + `<span class="flex shrink-0 items-center justify-center h-4 w-[22px] text-current opacity-75">${effortIndicatorIconMarkup(bars)}</span>`
    + `<span class="chat-input-thinking-level-label-slot">`
    + `<span class="chat-input-thinking-level-label-sizer" aria-hidden="true">${safeLabel}</span>`
    + `<span>${safeLabel}</span>`
    + `</span></span></button></div>`
  )
}

function composerCardMarkup(presentationSeed?: NewtabPresentationSeed | null): string {
  const modelLabel = presentationSeed?.runtime.modelLabel ?? MODEL_SELECTOR_LABEL
  const intelligenceLabel = presentationSeed?.runtime.intelligenceLabel ?? EFFORT_LEVEL_LABEL
  const intelligenceBars = presentationSeed?.runtime.intelligenceBars ?? EFFORT_TOTAL_BARS
  const showIntelligence = presentationSeed?.runtime.showIntelligence !== false
  return (
    `<div class="pointer-events-auto relative mx-auto w-full max-w-3xl">`
    + `<div data-chat-input-drop-zone="" class="rounded-2xl transition-colors">`
    + `<div data-chat-input-shell="" class="${COMPOSER_CARD_CLASS}">`
    + `<div class="flex flex-col">`
    + `<div class="flex flex-col gap-1">`
    + `<div data-sol-boot-composer-editor-row="" class="relative [&_.chat-input-scroll]:pr-24">`
    + `<div data-sol-boot-composer-focus-hint="" aria-hidden="true" `
    + `class="pointer-events-none absolute right-1 top-2.5 z-10 select-none whitespace-nowrap text-[11px] leading-4 text-[var(--chat-input-placeholder)]">${COMPOSER_FOCUS_HINT}</div>`
    + `<textarea data-sol-boot-composer-input="" rows="1" class="${COMPOSER_EDITOR_CLASS}" `
    + `style="min-height:${COMPOSER_BASE_HEIGHT_PX}px;max-height:${COMPOSER_MAX_HEIGHT_PX}px" `
    + `placeholder="${COMPOSER_PLACEHOLDER}" aria-label="Message" autocomplete="off" spellcheck="true"></textarea>`
    + `</div></div>`
    + `<div class="overflow-visible transition-all duration-120 ease-in-out mt-1.5 max-h-10 opacity-100">`
    + `<div class="flex items-center justify-between gap-3 px-0.5">`
    + `<div class="flex min-w-0 items-center gap-2">`
    + `<div class="-ml-1 shrink-0">`
    + `<button type="button" aria-label="Add context" title="Add context" `
    + `class="inline-flex items-center justify-center size-8 rounded-full text-[var(--chat-toolbar-icon)] transition-colors">${PLUS_ICON}</button>`
    + `</div>`
    + modelSelectorMarkup(modelLabel)
    + (showIntelligence ? effortIndicatorMarkup(intelligenceLabel, intelligenceBars) : '')
    + `</div>`
    + `<div class="flex shrink-0 items-center justify-end gap-1">`
    + `<button type="button" disabled data-sol-boot-composer-send="" aria-label="Send message" `
    + `class="inline-flex items-center justify-center size-8 rounded-full bg-[var(--chat-input-send-bg)] text-[var(--chat-input-send-fg)] disabled:pointer-events-none disabled:opacity-50 transition-none">${ARROW_UP_ICON}</button>`
    + `</div></div></div>`
    + `</div></div></div>`
  )
}

function startProjectControlsMarkup(): string {
  return (
    `<div class="newtab-controls"><div class="newtab-menu-anchor">`
    + `<button type="button" class="newtab-bottom-control newtab-project-control" aria-haspopup="menu" aria-expanded="false" title="Work in a project">`
    + FOLDER_PLUS_ICON
    + `<span class="newtab-control-label">Work in a project</span>`
    + CHEVRON_DOWN_ICON
    + `</button></div></div>`
  )
}

function startScreenMarkup(): string {
  // `--settled` renders the logo in its resting state (no float-in): the boot
  // shell is a still of the settled first frame, and the app suppresses the
  // enter animation on the boot-shell hydration path the same way.
  //
  // No default-browser banner here: its visibility is only known from an
  // async host status message (`newtab:default-browser-status`), so the app
  // omits it until that status arrives and the boot shell omits it to match.
  return (
    `<div class="internal-chat-start-screen internal-chat-start-screen--settled">`
    + SOL_LOGO_MARK_SVG
    + `</div>`
  )
}

function bootShellMarkup(
  startSurface: boolean,
  presentationSeed?: NewtabPresentationSeed | null,
): string {
  const surfaceClass = startSurface
    ? 'internal-chat-surface internal-chat-surface--start'
    : 'internal-chat-surface'

  // ChatSurfaceLayout (fullscreen) inside ChatPageShell (contentWidth="full").
  return (
    `<div class="relative h-full w-full overflow-hidden bg-[#fffefe] dark:bg-[#000000]">`
    + `<div class="pointer-events-none absolute inset-0">`
    + `<div class="absolute left-1/2 top-1/2 h-136 w-136 -translate-x-[65%] -translate-y-[20%] rounded-full bg-[radial-gradient(circle,var(--chat-page-glow-primary-start,rgba(255,191,211,0.04))_0%,var(--chat-page-glow-primary-mid,rgba(255,191,211,0.01))_38%,transparent_72%)] blur-2xl dark:bg-[radial-gradient(circle,var(--chat-page-glow-primary-start-dark,var(--chat-page-glow-primary-start,rgba(181,120,255,0.18)))_0%,var(--chat-page-glow-primary-mid-dark,var(--chat-page-glow-primary-mid,rgba(181,120,255,0.05)))_40%,transparent_72%)]"></div>`
    + `<div class="absolute left-1/2 top-1/2 h-120 w-120 translate-x-[5%] translate-y-[2%] rounded-full bg-[radial-gradient(circle,var(--chat-page-glow-secondary-start,rgba(255,224,230,0.05))_0%,var(--chat-page-glow-secondary-mid,rgba(255,224,230,0.01))_42%,transparent_72%)] blur-3xl dark:bg-[radial-gradient(circle,var(--chat-page-glow-secondary-start-dark,var(--chat-page-glow-secondary-start,rgba(255,214,240,0.12)))_0%,var(--chat-page-glow-secondary-mid-dark,var(--chat-page-glow-secondary-mid,rgba(255,214,240,0.04)))_42%,transparent_72%)]"></div>`
    + `</div>`
    + `<div class="relative z-10 h-full pt-0"><div class="relative flex h-full w-full flex-col"><div class="min-h-0 flex-1">`
    + `<div data-browser-shell-chat-presentation="fullscreen" data-sol-boot-surface="" class="relative flex h-full min-h-0 flex-col ${surfaceClass}" `
    + `style="--chat-transcript-bottom-inset:96px;--chat-bottom-dock-height:0px">`
    + `<div class="absolute inset-y-0 left-0 min-w-0 overflow-hidden" style="right:0px">`
    + `<div class="absolute inset-0 overflow-hidden">${startSurface ? startScreenMarkup() : ''}</div>`
    + `<div data-chat-input-frame="" class="pointer-events-none absolute inset-x-0 bottom-0 z-20 px-4 pb-1 pt-4" style="bottom:0px">`
    + `<div aria-hidden="true" data-chat-input-frame-underlay="" class="pointer-events-none absolute bottom-0 left-1/2 w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 bg-[#fffefe] dark:bg-[#000000] top-[24px]"></div>`
    + composerCardMarkup(presentationSeed)
    + (startSurface ? startProjectControlsMarkup() : '')
    + `</div>`
    + `</div>`
    + `</div>`
    + `</div></div></div>`
    + `</div>`
  )
}

function wireComposerTextarea(container: HTMLElement): void {
  const textarea = container.querySelector<HTMLTextAreaElement>('textarea[data-sol-boot-composer-input]')
  if (!textarea) return
  const sendButton = container.querySelector<HTMLButtonElement>('button[data-sol-boot-composer-send]')
  const editorRow = container.querySelector<HTMLElement>('[data-sol-boot-composer-editor-row]')
  const focusHint = container.querySelector<HTMLElement>('[data-sol-boot-composer-focus-hint]')

  const syncFocusHint = () => {
    if (!focusHint) return
    // Mirrors ChatInput's showFocusHint: hidden once the composer has real
    // keyboard focus (guest document focused) or holds any text. Cmd+T leaves
    // keyboard focus in the browser chrome's address bar, so the hint shows
    // on the settled newtab frame.
    const editorFocused = document.hasFocus() && document.activeElement === textarea
    const show = !editorFocused && textarea.value.trim().length === 0
    focusHint.style.display = show ? '' : 'none'
    // ChatInput pads the editor under the hint ([&_.chat-input-scroll]:pr-24).
    if (editorRow) {
      editorRow.classList.toggle('[&_.chat-input-scroll]:pr-24', show)
    }
  }

  const syncAffordances = () => {
    // Auto-grow like the TipTap editor (base 32px, scrolls past the cap).
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, COMPOSER_BASE_HEIGHT_PX), COMPOSER_MAX_HEIGHT_PX)}px`
    if (sendButton) sendButton.disabled = textarea.value.trim().length === 0
    syncFocusHint()
  }

  textarea.addEventListener('input', syncAffordances)
  textarea.addEventListener('focus', syncFocusHint)
  textarea.addEventListener('blur', syncFocusHint)
  window.addEventListener('focus', syncFocusHint)
  window.addEventListener('blur', syncFocusHint)
  textarea.addEventListener('compositionstart', () => setPrelaunchComposerComposing(true))
  textarea.addEventListener('compositionend', () => setPrelaunchComposerComposing(false))
  textarea.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
    // Enter = send in the real composer. Record the intent for the app to
    // replay after hydration, without inserting a literal newline into the
    // buffer. Shift+Enter falls through to the textarea's native newline,
    // matching the editor's hard break.
    event.preventDefault()
    if (textarea.value.trim().length > 0) {
      markPrelaunchComposerSubmitRequested()
    }
  })

  registerPrelaunchComposerTextarea(textarea)
  syncAffordances()
  textarea.focus({ preventScroll: true })
  syncFocusHint()
}

// Mirrors useInputFrameHeightVar (features/chat/host/hooks): publish the
// measured input-frame geometry as the same CSS variables the app computes,
// so the boot shell's logo/composer land on exactly the settled positions
// (the CSS fallbacks in browser-shell.css use a fixed 58px half-height that
// drifts from the measured frame).
const START_LOGO_GAP_PX = 32
const START_LOGO_MIN_WIDTH_PX = 56
const START_LOGO_MAX_WIDTH_PX = 78
const START_LOGO_WIDTH_VIEWPORT_RATIO = 0.07
const START_LOGO_HEIGHT_RATIO = 292 / 313
const START_GROUP_VERTICAL_OFFSET_PX = -8

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function syncBootShellInputFrameGeometry(container: HTMLElement): void {
  const surface = container.querySelector<HTMLElement>('[data-sol-boot-surface]')
  const inputFrame = container.querySelector<HTMLElement>('[data-chat-input-frame]')
  if (!surface || !inputFrame) return

  const inputFrameHeight = inputFrame.getBoundingClientRect().height
  if (!(inputFrameHeight > 0)) return
  const nextHeight = Math.ceil(inputFrameHeight)
  const surfaceRect = surface.getBoundingClientRect()
  const surfaceHeight = surfaceRect.height || window.innerHeight
  const surfaceWidth = surfaceRect.width || window.innerWidth
  const logoWidth = clamp(
    surfaceWidth * START_LOGO_WIDTH_VIEWPORT_RATIO,
    START_LOGO_MIN_WIDTH_PX,
    START_LOGO_MAX_WIDTH_PX,
  )
  const logoHeight = logoWidth * START_LOGO_HEIGHT_RATIO
  const bottomOffset = Number.parseFloat(window.getComputedStyle(inputFrame).bottom)
  const safeBottomOffset = Number.isFinite(bottomOffset) ? bottomOffset : 0

  const groupHeight = logoHeight + START_LOGO_GAP_PX + inputFrameHeight
  const groupTop = (surfaceHeight - groupHeight) / 2 + START_GROUP_VERTICAL_OFFSET_PX
  const inputTop = groupTop + logoHeight + START_LOGO_GAP_PX
  const startBottom = inputTop + inputFrameHeight
  const restingInputBottom = surfaceHeight - safeBottomOffset
  const startTranslateY = startBottom - restingInputBottom

  surface.style.setProperty('--chat-input-frame-height', `${nextHeight}px`)
  surface.style.setProperty('--chat-input-frame-half-height', `${nextHeight / 2}px`)
  surface.style.setProperty('--internal-chat-start-logo-height', `${logoHeight}px`)
  surface.style.setProperty('--internal-chat-start-input-top', `${inputTop + inputFrameHeight / 2}px`)
  surface.style.setProperty('--internal-chat-start-input-translate-y', `${startTranslateY}px`)
  surface.style.setProperty('--chat-transcript-bottom-inset', `${Math.max(nextHeight + 16, 96)}px`)
}

/**
 * Mounts the boot shell into its own element on <body> (the React app owns
 * `#app`). Removed via `dismissPrelaunchBootShell()` once the app's composer
 * has adopted the buffered input.
 */
export function mountChatBootShell(options: {
  startSurface: boolean
  presentationSeed?: NewtabPresentationSeed | null
}): void {
  if (document.getElementById(BOOT_SHELL_ELEMENT_ID)) return

  const container = document.createElement('div')
  container.id = BOOT_SHELL_ELEMENT_ID
  container.style.position = 'fixed'
  container.style.inset = '0'
  container.style.zIndex = '9999'
  const accent = options.presentationSeed?.profile.colorHex ?? DEFAULT_INTERNAL_CHAT_ACCENT
  for (const [name, value] of accentStyleVars(accent)) {
    container.style.setProperty(name, value)
  }
  container.innerHTML = bootShellMarkup(options.startSurface, options.presentationSeed)

  const handleResize = () => syncBootShellInputFrameGeometry(container)

  const mount = () => {
    if (!document.body) return
    document.body.appendChild(container)
    wireComposerTextarea(container)
    // Measure after the markup is live so the logo/composer sit exactly where
    // the app's measured layout (useInputFrameHeightVar) will put them.
    syncBootShellInputFrameGeometry(container)
    window.addEventListener('resize', handleResize)
  }

  if (document.body) {
    mount()
  } else {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  }

  onPrelaunchBootShellDismiss(() => {
    window.removeEventListener('resize', handleResize)
    container.remove()
  })
}
