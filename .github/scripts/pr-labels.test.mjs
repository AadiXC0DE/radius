import assert from 'node:assert/strict'
import test from 'node:test'

import { LABELS, TRUSTED_CONTRIBUTORS, areaLabels, desiredLabels, diffLabels, isFirstPr, isTrusted, sizeLabel, statusLabel } from './pr-labels.mjs'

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

test('areas come from changed paths', () => {
  assert.deepEqual(areaLabels(['packages/chat-ui/src/Message.tsx']), ['area/chat-ui'])
  assert.deepEqual(areaLabels(['radius/src/main/features/tabs/split.ts']), ['area/tabs'])
  assert.deepEqual(areaLabels(['radius/src/renderer/features/chat/x.ts', 'docs/install.mdx']), ['area/chat', 'area/docs'])
  assert.deepEqual(areaLabels(['radius/native/mac/shell.mm']), ['area/native'])
  assert.deepEqual(areaLabels(['.github/workflows/ci.yml']), ['area/ci'])
  assert.deepEqual(areaLabels(['packages/radius-app-sdk/src/index.ts']), ['area/apps'])
  assert.deepEqual(areaLabels(['radius/src/main/features/project-git/diff.ts']), ['area/terminal-git'])
  assert.deepEqual(areaLabels(['README.md']), ['area/docs'])
  assert.deepEqual(areaLabels(['radius/src/main/lib/misc.ts']), [])
})

test('every area and computed label is declared', () => {
  const paths = ['packages/chat-ui/a', '.github/a', 'docs/a', 'radius/native/a', 'examples/radius-apps-v2/a',
    'packages/ghostty-terminal/a', 'packages/radius-cli/a', 'radius/src/main/features/tabs/a', 'packages/chat-core/a']
  for (const label of areaLabels(paths)) assert.ok(LABELS[label], label)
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
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h')] }), 'waiting-on-author')
})

test('status: a push after the change request hands it back to maintainers', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h2', reviews: [review('m', 'CHANGES_REQUESTED', 'h1')] }), 'needs-maintainer')
})

test('status: a later approval or dismissal from the same reviewer clears the request', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('M', 'APPROVED', 'h')] }), 'needs-maintainer')
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('m', 'DISMISSED', 'h')] }), 'needs-maintainer')
})

test('status: plain comments do not clear a change request', () => {
  assert.equal(statusLabel({ draft: false, headSha: 'h', reviews: [review('m', 'CHANGES_REQUESTED', 'h'), review('m', 'COMMENTED', 'h')] }), 'waiting-on-author')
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
    ['size/S', 'area/chat-ui', 'first-pr', 'needs-maintainer'],
  )
})

test('apps/MCP area stays narrow', () => {
  assert.deepEqual(areaLabels(['radius/src/main/features/apps/runtime.ts']), ['area/apps'])
  assert.deepEqual(areaLabels(['radius/src/main/lib/mcp/client.ts']), ['area/apps'])
  assert.deepEqual(areaLabels(['radius/src/renderer/app/App.tsx']), [])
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

test('test-only PRs get areas from the radius/test/<topic>/ layout', () => {
  assert.deepEqual(areaLabels(['radius/test/tabs/split.test.ts']), ['area/tabs'])
  assert.deepEqual(areaLabels(['radius/test/terminal/replay.test.ts']), ['area/terminal-git'])
  assert.deepEqual(areaLabels(['radius/test/chat-input/composer.test.ts']), ['area/chat'])
  assert.deepEqual(areaLabels(['radius/test/codex-bridge/mcp-approvals.test.ts']), ['area/chat'])
  assert.deepEqual(areaLabels(['radius/test/browser-harness/run.test.ts']), ['area/browser-harness'])
  assert.deepEqual(areaLabels(['radius/test/native-shell/a.test.ts']), ['area/native'])
  assert.deepEqual(areaLabels(['radius/test/profiles/a.test.ts']), [])
})

test('maintainer PRs get only the maintainer label', () => {
  const pr = { draft: false, head: { sha: 'h' }, author_association: 'MEMBER', user: { login: 'm', type: 'User' } }
  assert.deepEqual(desiredLabels({ pr, files: [file('packages/chat-ui/a.tsx', 3000)], reviews: [], trustedContributors: ['m'] }), ['maintainer'])
  assert.deepEqual(diffLabels(['size/XL', 'area/chat', 'needs-maintainer', 'bug'], ['maintainer']), {
    add: ['maintainer'],
    remove: ['size/XL', 'area/chat', 'needs-maintainer'],
  })
})
