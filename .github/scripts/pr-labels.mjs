// PR labels: size, area, first-PR, and whose-turn status pills so the open PR
// list can be skimmed. Runs from .github/workflows/pr-labels.yml.
//
//   node .github/scripts/pr-labels.mjs pr      # relabel the PR in GITHUB_EVENT_PATH
//   node .github/scripts/pr-labels.mjs sweep   # relabel every open PR
//
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH (pr), DRY_RUN=1.
// Never checks out or runs PR code: everything comes from the REST API, so it is
// safe under pull_request_target.

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const LABELS = {
  'size/XS': { color: '3cbf00', description: 'Fewer than 10 lines changed' },
  'size/S': { color: '5d9801', description: '10-49 lines changed' },
  'size/M': { color: 'eebb00', description: '50-249 lines changed' },
  'size/L': { color: 'ff823f', description: '250-999 lines changed' },
  'size/XL': { color: 'd73a4a', description: '1000+ lines changed' },
  maintainer: { color: '6e40c9', description: 'Opened by a Radius maintainer' },
  'first-pr': { color: 'ff69b4', description: 'Author has no merged PR here yet. Review these first.' },
  trusted: { color: '0e8a16', description: 'Trusted contributor (see the contributor ladder in CONTRIBUTING.md)' },
  'needs-maintainer': { color: '1d76db', description: 'Waiting on a maintainer review' },
  'waiting-on-author': { color: 'c5def5', description: 'Changes requested; waiting on the author' },
  'area/chat': { color: 'bfd4f2', description: 'Chat runtime, agents, and providers' },
  'area/chat-ui': { color: 'bfd4f2', description: 'packages/chat-ui' },
  'area/tabs': { color: 'bfd4f2', description: 'Tabs, splits, navigation, and windows' },
  'area/browser-harness': { color: 'bfd4f2', description: 'Browser harness, automation, and the radius CLI' },
  'area/apps': { color: 'bfd4f2', description: 'Radius Apps runtime and SDK, and MCP' },
  'area/terminal-git': { color: 'bfd4f2', description: 'Terminal, project git, and worktrees' },
  'area/native': { color: 'bfd4f2', description: 'Native addons and the native shell' },
  'area/ci': { color: 'bfd4f2', description: 'CI, GitHub workflows, and build scripts' },
  'area/docs': { color: 'bfd4f2', description: 'Documentation' },
}

// A changed file gets every area whose pattern matches its path.
const FEATURE = (names) => new RegExp(`^radius/src/[^/]+/features/(${names})/`)
// Tests are grouped by topic directly under radius/test/, e.g. radius/test/tabs/ or radius/test/chat-input/.
const TEST = (names) => new RegExp(`^radius/test/(${names})/`)
const SHARED = (names) => new RegExp(`^radius/src/shared/(${names})/`)
export const AREAS = {
  'area/chat': [
    FEATURE('chat|cloud-agents|skills'),
    SHARED('chat|claude-code|pi|agent-runtime'),
    /^packages\/(chat-core|chat-agents)\//,
    TEST('chat[^/]*|codex-bridge|claude-code-bridge|pi|agent-runtime|cloud-agents'),
  ],
  'area/chat-ui': [/^packages\/chat-ui\//],
  'area/tabs': [
    FEATURE('tabs|navigation|contentview|sidebar|sidebar-overlay|window|shell|workspaces'),
    SHARED('tabs|navigation|workspaces'),
    /^radius\/src\/main\/windows\//,
    TEST('tabs|tab-tearout|navigation|windows'),
  ],
  'area/browser-harness': [
    FEATURE('browser-harness|automation|cli|browser-surfaces'),
    SHARED('browser-harness|browser-runtime'),
    /^radius\/src\/[^/]+\/browser-runtime\//,
    /^packages\/(browser-runtime|radius-cli)\//,
    TEST('browser-harness|automation|browser-surfaces'),
  ],
  'area/apps': [
    /^examples\/radius-apps/,
    /^packages\/radius-app-sdk\//,
    FEATURE('apps|mcp'),
    /^radius\/src\/[^/]+\/lib\/mcp\//,
    /^packages\/chat-ui\/src\/tools\/Mcp\//,
  ],
  'area/terminal-git': [
    FEATURE('terminal|project-git|worktrees'),
    SHARED('terminal'),
    /^packages\/ghostty-terminal\//,
    TEST('terminal|project-git|worktrees'),
  ],
  'area/native': [/^radius\/native\//, FEATURE('native-shell'), SHARED('native-shell'), TEST('native|native-shell')],
  'area/ci': [/^\.github\//, /^radius\/(scripts|build)\//, /^(Makefile|turbo\.json)$/],
  'area/docs': [/^docs\//, /^[^/]+\.md$/, /^radius\/docs\//],
}

// Lockfiles and snapshots would otherwise make dependency bumps look XL.
const IGNORED_FOR_SIZE = [/(^|\/)pnpm-lock\.yaml$/, /\.snap$/]

// Maintainers hand-pick these authors; edit .github/trusted-contributors.json to add or remove one.
// The sweep removes the label from open PRs once an author leaves the list.
export const TRUSTED_CONTRIBUTORS = JSON.parse(readFileSync(new URL('../trusted-contributors.json', import.meta.url), 'utf8')).authors

// Org members' PRs get only the `maintainer` label: the rest is noise on core-team work.
const MAINTAINER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER'])

const FIRST_PR_ASSOCIATIONS = new Set(['FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'NONE'])

// ---------------------------------------------------------------------------
// Pure decision logic (covered by pr-labels.test.mjs)
// ---------------------------------------------------------------------------

/** @param {{filename: string, additions: number, deletions: number}[]} files */
export function sizeLabel(files) {
  const lines = files
    .filter((f) => !IGNORED_FOR_SIZE.some((re) => re.test(f.filename)))
    .reduce((sum, f) => sum + f.additions + f.deletions, 0)
  if (lines < 10) return 'size/XS'
  if (lines < 50) return 'size/S'
  if (lines < 250) return 'size/M'
  if (lines < 1000) return 'size/L'
  return 'size/XL'
}

/** @param {string[]} paths */
export function areaLabels(paths) {
  return Object.entries(AREAS)
    .filter(([, patterns]) => paths.some((p) => patterns.some((re) => re.test(p))))
    .map(([label]) => label)
}

/** True while the author has no merged PR in this repo. Bots never count. */
export function isFirstPr({ authorAssociation, userType, login }) {
  if (userType === 'Bot' || String(login).endsWith('[bot]')) return false
  return FIRST_PR_ASSOCIATIONS.has(authorAssociation)
}

/**
 * Whose turn is it? Drafts get no status. A change request on the current head
 * commit (that no later review from the same reviewer superseded) means the
 * author still owes a push; anything else is waiting on a maintainer.
 * @param {{draft: boolean, headSha: string, reviews: {user: {login: string}|null, state: string, commit_id: string}[]}} input
 */
export function statusLabel({ draft, headSha, reviews }) {
  if (draft) return null
  const latestByReviewer = new Map()
  for (const review of reviews) {
    if (!review.user || review.state === 'COMMENTED' || review.state === 'PENDING') continue
    latestByReviewer.set(review.user.login.toLowerCase(), review)
  }
  const blocked = [...latestByReviewer.values()].some(
    (r) => r.state === 'CHANGES_REQUESTED' && r.commit_id === headSha,
  )
  return blocked ? 'waiting-on-author' : 'needs-maintainer'
}

export function isTrusted(login, trustedContributors = TRUSTED_CONTRIBUTORS) {
  const needle = String(login ?? '').toLowerCase()
  return needle !== '' && trustedContributors.some((a) => a.toLowerCase() === needle)
}

/** Labels this script owns on a PR; everything else is left alone. */
export function desiredLabels({ pr, files, reviews, trustedContributors = TRUSTED_CONTRIBUTORS }) {
  if (MAINTAINER_ASSOCIATIONS.has(pr.author_association) && pr.user?.type !== 'Bot') return ['maintainer']
  const labels = [sizeLabel(files), ...areaLabels(files.map((f) => f.filename))]
  if (isFirstPr({ authorAssociation: pr.author_association, userType: pr.user?.type, login: pr.user?.login })) {
    labels.push('first-pr')
  }
  if (isTrusted(pr.user?.login, trustedContributors)) labels.push('trusted')
  const status = statusLabel({ draft: pr.draft, headSha: pr.head.sha, reviews })
  if (status) labels.push(status)
  return labels
}

export function diffLabels(current, desired) {
  const managed = new Set(Object.keys(LABELS))
  const have = new Set(current.filter((l) => managed.has(l)))
  const want = new Set(desired)
  return {
    add: [...want].filter((l) => !have.has(l)),
    remove: [...have].filter((l) => !want.has(l)),
  }
}

// ---------------------------------------------------------------------------
// GitHub I/O
// ---------------------------------------------------------------------------

function client() {
  const token = process.env.GITHUB_TOKEN
  const repo = process.env.GITHUB_REPOSITORY
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required')

  async function request(method, path, body) {
    const url = path.startsWith('https://') ? path : `https://api.github.com${path}`
    const res = await fetch(url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok && res.status !== 404) {
      throw new Error(`${method} ${path} -> ${res.status}: ${await res.text()}`)
    }
    return { status: res.status, link: res.headers.get('link'), data: res.status === 204 ? null : await res.json() }
  }

  async function paginate(path) {
    const out = []
    let next = `${path}${path.includes('?') ? '&' : '?'}per_page=100`
    while (next) {
      const { data, link } = await request('GET', next)
      out.push(...(data ?? []))
      next = link?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null
    }
    return out
  }

  return { repo, request, paginate }
}

async function ensureLabels(gh) {
  const existing = new Set((await gh.paginate(`/repos/${gh.repo}/labels`)).map((l) => l.name))
  for (const [name, { color, description }] of Object.entries(LABELS)) {
    if (existing.has(name)) continue
    console.log(`creating label ${name}`)
    await gh.request('POST', `/repos/${gh.repo}/labels`, { name, color, description })
  }
}

async function relabel(gh, pr, dryRun) {
  const [files, reviews] = await Promise.all([
    gh.paginate(`/repos/${gh.repo}/pulls/${pr.number}/files`),
    gh.paginate(`/repos/${gh.repo}/pulls/${pr.number}/reviews`),
  ])
  const current = pr.labels.map((l) => l.name)
  const { add, remove } = diffLabels(current, desiredLabels({ pr, files, reviews }))
  console.log(`#${pr.number}: +[${add.join(', ')}] -[${remove.join(', ')}]`)
  if (dryRun) return
  if (add.length) {
    await gh.request('POST', `/repos/${gh.repo}/issues/${pr.number}/labels`, { labels: add })
  }
  for (const name of remove) {
    await gh.request('DELETE', `/repos/${gh.repo}/issues/${pr.number}/labels/${encodeURIComponent(name)}`)
  }
}

async function runPr() {
  const gh = client()
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const number = event.pull_request?.number
  if (!number) throw new Error('event has no pull_request')
  // Re-read the PR: the event payload's labels and draft flag can be stale by now.
  const { data: pr } = await gh.request('GET', `/repos/${gh.repo}/pulls/${number}`)
  if (pr.state !== 'open') return
  const dryRun = process.env.DRY_RUN === '1'
  if (!dryRun) await ensureLabels(gh)
  await relabel(gh, pr, dryRun)
}

async function runSweep() {
  const gh = client()
  const dryRun = process.env.DRY_RUN === '1'
  if (!dryRun) await ensureLabels(gh)
  const prs = await gh.paginate(`/repos/${gh.repo}/pulls?state=open`)
  for (const { number } of prs) {
    // Re-read right before deciding: a per-PR run may have relabeled it, or the
    // author may have pushed, since the list request.
    const { data: pr } = await gh.request('GET', `/repos/${gh.repo}/pulls/${number}`)
    if (pr.state === 'open') await relabel(gh, pr, dryRun)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const mode = process.argv[2]
  const run = mode === 'pr' ? runPr : mode === 'sweep' ? runSweep : null
  if (!run) {
    console.error('usage: pr-labels.mjs pr|sweep')
    process.exit(2)
  }
  run().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
