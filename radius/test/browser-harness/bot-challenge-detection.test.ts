import test from 'node:test'
import assert from 'node:assert/strict'

import { detectBotChallenge } from '../../src/main/features/browser-harness/operations/bot-challenge-detection.ts'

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
