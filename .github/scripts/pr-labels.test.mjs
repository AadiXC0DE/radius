import assert from 'node:assert/strict'
import test from 'node:test'

import { LABELS, TRUSTED_CONTRIBUTORS, desiredLabels, diffLabels, isFirstPr, isTrusted, sizeLabel, statusLabel } from './pr-labels.mjs'

const file = (filename, additions, deletions = 0) => ({ filename, additions, deletions })

test('size buckets by added + deleted lines', () => {
  assert.equal(sizeLabel([file('a.ts', 9)]), 'size/XS')
  assert.equal(sizeLabel([file('a.ts', 5, 5)]), 'size/S')
  assert.equal(sizeLabel([file('a.ts', 249)]), 'size/M')
  assert.equal(sizeLabel([file('a.ts', 250)]), 'size/L')
  assert.equal(sizeLabel([file('a.ts', 600, 400)]), 'size/XL')
})

test('size ignores lockfiles and snapshots', () => {
  assert.equal(sizeLabel([file('pnpm-lock.yaml', 5000), file('x/__snapshots__/a.snap', 900), file('package.json', 2)]), 'size/XS')
})



test('first-pr: no merged PR yet, humans only', () => {
  assert.equal(isFirstPr({ authorAssociation: 'FIRST_TIME_CONTRIBUTOR', userType: 'User', login: 'a' }), true)
  assert.equal(isFirstPr({ authorAssociation: 'FIRST_TIMER', userType: 'User', login: 'a' }), true)
  assert.equal(isFirstPr({ authorAssociation: 'CONTRIBUTOR', userType: 'User', login: 'a' }), false)
  assert.equal(isFirstPr({ authorAssociation: 'MEMBER', userType: 'User', login: 'a' }), false)
  assert.equal(isFirstPr({ authorAssociation: 'NONE', userType: 'Bot', login: 'dependabot[bot]' }), false)
})

const review = (login, state, commit_id) => ({ user: { login }, state, commit_id })

test('status: drafts get none', () => {
  assert.equal(statusLabel({ draft: true, headSha: 'h', reviews: [] }), null)
})

test('status: changes requested on head means waiting on author', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h')] }), 'needs-author')
})

test('status: a push after the change request hands it back to maintainers', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h2', reviews: [review('m', 'CHANGES_REQUESTED', 'h1')] }), 'needs-maintainer')
})

test('status: a later approval or dismissal from the same reviewer clears the request', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('M', 'APPROVED', 'h')] }), 'needs-maintainer')
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('m', 'DISMISSED', 'h')] }), 'needs-maintainer')
})

test('status: plain comments do not clear a change request', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('m', 'COMMENTED', 'h')] }), 'needs-author')
})

test('diff only touches managed labels', () => {
  const { add, remove } = diffLabels(['bug', 'size/L', 'needs-maintainer', 'needs-discussion'], ['size/S', 'needs-maintainer'])
  assert.deepEqual(add, ['size/S'])
  assert.deepEqual(remove, ['size/L'])
})

test('desiredLabels end to end', () => {
  const pr = { draft: false, head: { sha: 'h' }, author_association: 'FIRST_TIME_CONTRIBUTOR', user: { login: 'new', type: 'User' } }
  assert.deepEqual(
    desiredLabels({ pr, files: [file('packages/chat-ui/a.tsx', 30)], reviews: [] }),
    ['size/S', 'first-pr', 'needs-maintainer'],
  )
})


test('trusted: listed authors only, case-insensitive', () => {
  assert.ok(Array.isArray(TRUSTED_CONTRIBUTORS))
  assert.equal(isTrusted('Alice', ['alice']), true)
  assert.equal(isTrusted('bob', ['alice']), false)
  assert.equal(isTrusted(undefined, ['alice']), false)
  const pr = { draft: true, head: { sha: 'h' }, author_association: 'CONTRIBUTOR', user: { login: 'Alice', type: 'User' } }
  assert.deepEqual(desiredLabels({ pr, files: [file('a.ts', 1)], reviews: [], trustedContributors: ['alice'] }), ['size/XS', 'trusted'])
  assert.deepEqual(desiredLabels({ pr, files: [file('a.ts', 1)], reviews: [], trustedContributors: [] }), ['size/XS'])
})

test('trusted label is removed when an author leaves the list', () => {
  assert.deepEqual(diffLabels(['trusted', 'size/XS'], ['size/XS']).remove, ['trusted'])
})



test('maintainer PRs get only the maintainer label', () => {
  const pr = { draft: false, head: { sha: 'h' }, author_association: 'CONTRIBUTOR', user: { login: 'm', type: 'User' } }
  const files = [file('packages/chat-ui/a.tsx', 3000)]
  assert.deepEqual(desiredLabels({ pr, files, reviews: [], isMaintainer: true, trustedContributors: ['m'] }), ['maintainer'])
  assert.deepEqual(desiredLabels({ pr, files, reviews: [], isMaintainer: false, trustedContributors: [] }), ['size/XL', 'needs-maintainer'])
  assert.deepEqual(diffLabels(['size/XL', 'area/chat', 'needs-maintainer', 'waiting-on-author', 'bug'], ['maintainer']), {
    add: ['maintainer'],
    remove: ['size/XL', 'area/chat', 'needs-maintainer', 'waiting-on-author'],
  })
})

// WCAG 2.x relative luminance / contrast ratio.
const luminance = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
// GitHub's light theme picks black or white text by perceived lightness (switch at 0.453).
const githubLightText = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.453 ? '000000' : 'ffffff'
}

test('label colors meet WCAG AA contrast in light and dark themes', () => {
  for (const [name, { color }] of Object.entries(LABELS)) {
    const light = contrast(color, githubLightText(color))
    assert.ok(light >= 4.5, `${name} light-theme text contrast ${light.toFixed(2)}`)
    // Dark theme tints the pill and draws the text in (a lightened) label color: worst case is the raw color on the page.
    const dark = contrast(color, '0d1117')
    assert.ok(dark >= 4.5, `${name} dark-theme contrast ${dark.toFixed(2)}`)
  }
})

test('size colors get steadily darker so size reads without hue', () => {
  const sizes = ['size/XS', 'size/S', 'size/M', 'size/L', 'size/XL'].map((n) => luminance(LABELS[n].color))
  for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i] < sizes[i - 1])
})

test('alphabetical order (how GitHub renders) puts whose-turn before size', () => {
  const order = ['first-pr', 'needs-author', 'needs-maintainer', 'size/XL', 'trusted'].sort()
  assert.ok(order.indexOf('needs-author') < order.indexOf('size/XL'))
  assert.ok(order.indexOf('needs-maintainer') < order.indexOf('size/XL'))
  assert.ok(order.indexOf('first-pr') < order.indexOf('needs-maintainer'))
})
