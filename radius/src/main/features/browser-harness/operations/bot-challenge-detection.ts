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
  /** `src title` of visible, widget-sized iframes. */
  frames?: string[]
}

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

/** Only short pages match on body text, so an article that mentions CAPTCHAs does not. */
const TEXT_MATCH_MAX_PAGE_CHARS = 4_000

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
  for (const frame of signals.frames ?? []) {
    const byFrame = firstMatch(frame, FRAME_PATTERNS)
    if (byFrame) return byFrame
  }
  const textLength = signals.textLength ?? signals.text?.length ?? 0
  if (textLength <= TEXT_MATCH_MAX_PAGE_CHARS) return firstMatch(signals.text, TEXT_PATTERNS)
  return null
}
