import test from 'node:test'
import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'

import { BOT_CHALLENGE_PROBE_SOURCE, detectBotChallenge } from '../../src/main/features/browser-harness/operations/bot-challenge-detection.ts'

// The five pages that blocked fleet-250-1111-gpt61sol-900s-r1.
test('detects the challenge pages that blocked the fleet run', () => {
  assert.equal(
    detectBotChallenge({ url: 'https://www.amazon.com/checkpoint/continue?token=v1.x', title: 'Amazon.com' }),
    'Amazon verification checkpoint',
  )
  assert.equal(
    detectBotChallenge({ url: 'https://www.google.com/sorry/index?continue=https://www.google.com/search', title: 'google.com' }),
    'Google unusual-traffic CAPTCHA',
  )
  assert.equal(
    detectBotChallenge({ url: 'https://www.cars.com/shopping/results/', title: 'Just a moment...', text: 'Performing security verification' }),
    'Cloudflare challenge',
  )
  assert.equal(
    detectBotChallenge({ url: 'https://sourceforge.net/directory/', title: 'sourceforge.net', text: 'Performing security verification\nThis website uses a security service.' }),
    'Cloudflare challenge',
  )
  assert.equal(
    detectBotChallenge({ url: 'https://www.target.com/s?searchTerm=pizza', title: 'target.com', text: 'Quick verification\nPress & Hold' }),
    'press-and-hold challenge',
  )
})

test('detects widget iframes', () => {
  assert.equal(
    detectBotChallenge({ url: 'https://example.com/login', frames: ['https://www.google.com/recaptcha/api2/anchor?k=x reCAPTCHA'] }),
    'reCAPTCHA',
  )
  assert.equal(
    detectBotChallenge({ url: 'https://example.com/', frames: ['https://challenges.cloudflare.com/cdn-cgi/x Widget containing a Cloudflare security challenge'] }),
    'Cloudflare Turnstile',
  )
})

test('ignores ordinary pages', () => {
  assert.equal(detectBotChallenge({ url: 'https://www.amazon.com/s?k=headphones', title: 'Amazon.com : headphones', text: 'Results' }), null)
  assert.equal(detectBotChallenge({}), null)
})

test('a long article that mentions a challenge phrase does not match on text', () => {
  const text = `How sites verify you are human. ${'word '.repeat(2000)}`
  assert.equal(
    detectBotChallenge({ url: 'https://blog.example.com/bots', title: 'How bot detection works', text: text.slice(0, 2000), textLength: text.length }),
    null,
  )
})

// fleet-250-1113-gpt61sol-seeded-r5: Target's "Quick verification" modal is a
// full-viewport iframe with no src or title. The words are inside the frame,
// so the page's own text is the store page underneath.
test('detects the PerimeterX press-and-hold modal by the iframe id', () => {
  const modal = '  px-captcha-modal  '
  assert.equal(
    detectBotChallenge({
      url: 'https://www.target.com/s?searchTerm=frozen+cheese+pizza',
      title: 'target.com/s?searchTerm=frozen+cheese+pizza',
      text: 'skip to main content skip to footer Ship to 94110 San Francisco Central',
      textLength: 9_000,
      frames: [modal],
      largeFrames: [modal],
    }),
    'press-and-hold challenge',
  )
})

// Same run: a job-search form and a market-data page embed the reCAPTCHA
// checkbox. They were flagged as bot challenges on every result.
test('a CAPTCHA checkbox embedded in a long content page is not a challenge', () => {
  const widget = 'https://www.google.com/recaptcha/api2/anchor?k=x reCAPTCHA   '
  assert.equal(
    detectBotChallenge({
      url: 'https://corporate.target.com/careers/job-search?query=Human%20Resources',
      title: 'Search jobs',
      text: 'Search 8 results for Human Resources',
      textLength: 12_000,
      frames: [widget],
      largeFrames: [],
    }),
    null,
  )
})

test('an opened challenge popup counts on a long page; the same widget counts on a short one', () => {
  const grid = 'https://www.google.com/recaptcha/api2/bframe?k=x recaptcha challenge expires in two minutes   '
  assert.equal(
    detectBotChallenge({ url: 'https://example.com/signup', text: 'Create your account', textLength: 12_000, frames: [grid], largeFrames: [grid] }),
    'reCAPTCHA',
  )
  const widget = 'https://www.google.com/recaptcha/api2/anchor?k=x reCAPTCHA   '
  assert.equal(
    detectBotChallenge({ url: 'https://example.com/check', text: 'Please verify to continue', textLength: 25, frames: [widget], largeFrames: [] }),
    'reCAPTCHA',
  )
})

// The probe runs in the page. jsdom has no layout, so each iframe's box comes
// from a data attribute.
function probe(html: string, viewport = { width: 512, height: 782 }) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only' })
  const { window } = dom
  Object.defineProperty(window, 'innerWidth', { value: viewport.width })
  Object.defineProperty(window, 'innerHeight', { value: viewport.height })
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent ?? '' } })
  window.HTMLIFrameElement.prototype.getBoundingClientRect = function () {
    const [width, height] = (this.getAttribute('data-box') ?? '0x0').split('x').map(Number)
    return { x: 0, y: 0, width, height, top: 0, left: 0, right: width, bottom: height, toJSON() {} } as DOMRect
  }
  return window.eval(BOT_CHALLENGE_PROBE_SOURCE) as { text: string; textLength: number; frames: string[]; largeFrames: string[] }
}

test('the page probe reports a frame by id and marks page-dominating frames as large', () => {
  const store = `<p>${'Frozen pizza results. '.repeat(400)}</p>`
  const target = probe(`${store}<iframe id="px-captcha-modal" data-box="512x782"></iframe>`)
  assert.equal(target.largeFrames.length, 1)
  assert.match(target.largeFrames[0], /px-captcha-modal/)
  assert.equal(detectBotChallenge({ url: 'https://www.target.com/s?searchTerm=pizza', ...target }), 'press-and-hold challenge')

  const careers = probe(`${store}<iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?k=x" data-box="304x78"></iframe>`, { width: 1280, height: 800 })
  assert.equal(careers.frames.length, 1)
  assert.equal(careers.largeFrames.length, 0)
  assert.equal(detectBotChallenge({ url: 'https://corporate.target.com/careers', ...careers }), null)

  const badge = probe('<div class="grecaptcha-badge"><iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor" data-box="256x60"></iframe></div><iframe data-box="100x40" title="reCAPTCHA"></iframe>')
  assert.equal(badge.frames.length, 0)
})

// fleet-target-1114-pr1113-r1: the job-search results page (8 results, about
// 2,400 characters) was still flagged after long pages were excluded.
test('a CAPTCHA checkbox on a short results page is not a challenge either', () => {
  const widget = 'https://www.google.com/recaptcha/api2/anchor?k=x reCAPTCHA   '
  assert.equal(
    detectBotChallenge({
      url: 'https://corporate.target.com/careers/job-search?currentPage=1&query=Human%20Resources',
      text: 'Skip to main navigation Search Filters Saved jobs (0) 8 results for Human Resources',
      textLength: 2_446,
      frames: [widget],
      largeFrames: [],
    }),
    null,
  )
})
