/**
 * Pure detection of bot challenges (CAPTCHA widgets and "verify you are
 * human" interstitials) from cheap page signals. Kept free of Electron
 * imports so it is unit-testable; `captcha-skill-injection.ts` gathers the
 * signals and decides what to attach to the tool result.
 */
export type BotChallengeSignals = {
  url?: string
  title?: string
  /** Leading slice of the page's visible text. */
  text?: string
  /** Full visible-text length; long pages only match on URL, title or frames. */
  textLength?: number
  /** `src title id name class` of visible, widget-sized iframes. */
  frames?: string[]
  /**
   * The subset of `frames` that dominates the page: a challenge popup (image
   * grid) or a full-viewport modal. These count on any page. A small embedded
   * widget (the reCAPTCHA checkbox in a contact or job-search form) only counts
   * on a short page, where it is the page.
   */
  largeFrames?: string[]
}

// Runs in the page. Visible, widget-sized iframes only: the invisible
// reCAPTCHA badge sits on many ordinary pages and is not a challenge. A frame
// is identified by its id, name and class as well as src and title: the
// PerimeterX "press & hold" modal is a full-viewport iframe with no src or
// title, only id="px-captcha-modal" (missed on Target in
// fleet-250-1113-gpt61sol-seeded-r5). A frame is "large" when it is a popup
// or covers a quarter of the viewport.
export const BOT_CHALLENGE_PROBE_SOURCE = `(() => {
  const text = (document.body && document.body.innerText) || ''
  const frames = []
  const largeFrames = []
  const viewportArea = Math.max(1, window.innerWidth * window.innerHeight)
  for (const el of document.querySelectorAll('iframe')) {
    if (el.closest('.grecaptcha-badge')) continue
    const r = el.getBoundingClientRect()
    if (r.width < 200 || r.height < 60) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    const cls = typeof el.className === 'string' ? el.className : ''
    const signature = [el.src || '', el.title || '', el.id || '', el.getAttribute('name') || '', cls].join(' ').slice(0, 400)
    frames.push(signature)
    if ((r.width >= 300 && r.height >= 300) || (r.width * r.height) / viewportArea >= 0.25) largeFrames.push(signature)
    if (frames.length >= 8) break
  }
  return { text: text.slice(0, 2000), textLength: text.length, frames, largeFrames }
})()`

const URL_PATTERNS: Array<[RegExp, string]> = [
  [/\/cdn-cgi\/challenge-platform\//i, 'Cloudflare challenge'],
  [/google\.[a-z.]+\/sorry\//i, 'Google unusual-traffic CAPTCHA'],
  [/amazon\.[a-z.]+\/(?:errors\/validateCaptcha|checkpoint\/)/i, 'Amazon verification checkpoint'],
  [/geo\.captcha-delivery\.com/i, 'DataDome CAPTCHA'],
]

const TITLE_PATTERNS: Array<[RegExp, string]> = [
  [/^just a moment/i, 'Cloudflare challenge'],
  [/^attention required/i, 'Cloudflare challenge'],
  [/^human verification\b|verify (?:you are|you're) (?:a )?human/i, 'human verification page'],
  [/^(?:robot check|security check(?:point)?)\b/i, 'security check page'],
]

const TEXT_PATTERNS: Array<[RegExp, string]> = [
  [/performing security verification|checking (?:if the site connection is secure|your browser)/i, 'Cloudflare challenge'],
  [/verif(?:y|ying) (?:that )?you are (?:a )?human|confirm (?:that )?you are (?:a )?human|prove you(?:'re| are) (?:a )?human/i, 'human verification page'],
  [/unusual traffic from your computer network/i, 'Google unusual-traffic CAPTCHA'],
  [/i['’]m not a robot|i am not a robot|are you a robot/i, 'checkbox CAPTCHA'],
  [/press (?:&|and) hold/i, 'press-and-hold challenge'],
  [/quick verification|complete the security check|security verification/i, 'security verification page'],
  [/enter the characters you see|type the characters/i, 'text CAPTCHA'],
  [/slide to (?:verify|complete)|drag the slider|complete the puzzle/i, 'slider CAPTCHA'],
]

const FRAME_PATTERNS: Array<[RegExp, string]> = [
  [/recaptcha/i, 'reCAPTCHA'],
  [/hcaptcha/i, 'hCaptcha'],
  [/challenges\.cloudflare\.com|turnstile/i, 'Cloudflare Turnstile'],
  [/arkoselabs|funcaptcha/i, 'Arkose challenge'],
  [/captcha-delivery|px-captcha|perimeterx|human\s?security/i, 'press-and-hold challenge'],
]

/** Only short pages match on body text or a small widget, so an article that mentions CAPTCHAs does not. */
const TEXT_MATCH_MAX_PAGE_CHARS = 4_000
/** A small embedded widget counts only on a near-empty page: a notice, the widget, a button. */
const WIDGET_MATCH_MAX_PAGE_CHARS = 600

function firstMatch(value: string | undefined, patterns: Array<[RegExp, string]>): string | null {
  if (!value) return null
  for (const [pattern, label] of patterns) {
    if (pattern.test(value)) return label
  }
  return null
}

/** Returns a short label for the challenge on the page, or null when there is none. */
export function detectBotChallenge(signals: BotChallengeSignals): string | null {
  const byUrl = firstMatch(signals.url, URL_PATTERNS)
  if (byUrl) return byUrl
  const byTitle = firstMatch(signals.title, TITLE_PATTERNS)
  if (byTitle) return byTitle
  for (const frame of signals.largeFrames ?? []) {
    const byFrame = firstMatch(frame, FRAME_PATTERNS)
    if (byFrame) return byFrame
  }
  // Past this point only a short page counts. A long page that embeds a
  // CAPTCHA widget, or mentions one, is ordinary content: on
  // fleet-250-1113-gpt61sol-seeded-r5 a job-search form and a market-data page
  // with a reCAPTCHA checkbox were flagged on every result (10 and 12 times).
  const textLength = signals.textLength ?? signals.text?.length ?? 0
  if (textLength > TEXT_MATCH_MAX_PAGE_CHARS) return null
  // A small widget is the challenge only when the page holds little else. A
  // results page with a few rows is short too (Target's job search with eight
  // results is about 2,400 characters) and still embeds the checkbox.
  if (textLength <= WIDGET_MATCH_MAX_PAGE_CHARS) {
    for (const frame of signals.frames ?? []) {
      const byFrame = firstMatch(frame, FRAME_PATTERNS)
      if (byFrame) return byFrame
    }
  }
  return firstMatch(signals.text, TEXT_PATTERNS)
}
