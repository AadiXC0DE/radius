import type { WebContents } from 'electron'

import { getSkill, stripSkillFrontmatter } from '../../../lib/skills/skills-service.ts'
import { getBrowserPageSession } from '../page-session/index.ts'

import { detectBotChallenge, type BotChallengeSignals } from './bot-challenge-detection.ts'
import { withTimeout } from './browser-harness-utils.ts'

const CAPTCHA_SKILL_ID = 'captcha-solver'
const PROBE_TIMEOUT_MS = 1_500

type SessionWithCaptchaSkill = {
  captchaSkillInjected: boolean
}

export type CaptchaSkillInjection = {
  detected: string
  instructions: string
}

// Runs in the page. Visible, widget-sized iframes only: the invisible
// reCAPTCHA badge sits on many ordinary pages and is not a challenge.
const PROBE_SOURCE = `(() => {
  const text = (document.body && document.body.innerText) || ''
  const frames = []
  for (const el of document.querySelectorAll('iframe')) {
    if (el.closest('.grecaptcha-badge')) continue
    const r = el.getBoundingClientRect()
    if (r.width < 200 || r.height < 60) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    frames.push(((el.src || '') + ' ' + (el.title || '')).slice(0, 300))
    if (frames.length >= 8) break
  }
  return { text: text.slice(0, 2000), textLength: text.length, frames }
})()`

async function probePage(wc: WebContents): Promise<BotChallengeSignals> {
  const base = { url: wc.getURL(), title: wc.getTitle() }
  try {
    const probed = await withTimeout(
      Promise.resolve(getBrowserPageSession(wc).evaluatePageFunction(PROBE_SOURCE, [], { world: 'main', readonly: false })),
      PROBE_TIMEOUT_MS,
      'captcha skill probe',
    ) as Pick<BotChallengeSignals, 'text' | 'textLength' | 'frames'> | null
    return { ...base, ...probed }
  } catch {
    return base
  }
}

/**
 * When the page is a bot challenge, attaches the captcha-solver skill to the
 * tool result so the agent has it at the moment it needs it. Agents pointed
 * at the skill by name never went and read it (0 of 250 tasks on
 * fleet-250-1111-gpt61sol-900s-r1; six met a challenge). The full body goes
 * out once per session; later detections carry a one-line reminder.
 */
export async function captchaSkillInjectionFor(
  session: SessionWithCaptchaSkill,
  wc: WebContents,
): Promise<CaptchaSkillInjection | undefined> {
  try {
    if (wc.isDestroyed()) return undefined
    const detected = detectBotChallenge(await probePage(wc))
    if (!detected) return undefined
    if (session.captchaSkillInjected) {
      return {
        detected,
        instructions: 'A bot challenge is on this page. Follow the captcha-solver skill already provided in this session before reporting a blocker.',
      }
    }
    const skill = await getSkill(CAPTCHA_SKILL_ID)
    if (!skill.success || !skill.content?.trim()) {
      console.warn('[browser-harness:captcha-skill] skill not found', { detected })
      return undefined
    }
    session.captchaSkillInjected = true
    console.info('[browser-harness:captcha-skill] injected', { detected, url: wc.getURL() })
    return {
      detected,
      instructions: [
        'A bot challenge is on this page. Try to clear it with the captcha helpers below before reporting a blocker. Some interstitials clear on their own: wait a few seconds and re-observe first.',
        '',
        stripSkillFrontmatter(skill.content).trim(),
      ].join('\n'),
    }
  } catch (error) {
    console.warn('[browser-harness:captcha-skill] injection failed', { error })
    return undefined
  }
}
