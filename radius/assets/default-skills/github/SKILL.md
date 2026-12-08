---
name: github
description: Read this skill for any GitHub task — pull requests (open, review, comment, merge, close), issues, GitHub Actions, CI runs, debugging a failing workflow or check, repos, branches, tags, releases, secrets, gists, or repo settings — whether on github.com in the browser or working from a local repo.
---

# GitHub

## Keywords

- github, pull request, PR, issue, repo
- review / comment on / open / merge / close a PR
- GitHub Actions, CI, workflow run, failing check, action logs
- tags, releases, secrets, repo settings, branch protection

## Pick the right channel

GitHub work goes through three channels. Choose per task, not by habit:

| Task | Channel |
| --- | --- |
| Read data (PRs, issues, runs, tags, releases, …) | `gh` in the terminal, always `--json … --jq …` |
| Write (comment, open/merge/close PR, release, secret, dispatch, …) | `gh` in the terminal |
| Navigate / show the user something | `browser_navigate` to a constructed URL — see `references/url-cookbook.md` next to this file |
| Visual confirmation, or `gh` unavailable | Browser tools |

`gh` is the user's already-authenticated GitHub CLI. Never click or scrape through pages for data `gh` returns in one call, and never paginate the UI when a deep link with search qualifiers exists.

## First: capability check + repo context (once per chat)

```bash
command -v gh && gh auth status 2>&1 | head -5
```

If `gh` is missing or unauthenticated, use the "Without gh" section below.

Then resolve which repo the user means, cheapest source first:

1. **Attached project / cwd is a git repo** — `gh` infers the repo from the remote. No `-R` flag needed; skip the rest.
2. **A GitHub page is attached or active** — confirm the tab URL is on github.com first (`browser_tabs`); evaluating on a chat/internal surface fails with a protocol parse error. Then read its meta tags via `browser_run`:
   ```js
   return await tab.playwright.evaluate(() => ({
     repo: document.querySelector('meta[name="octolytics-dimension-repository_nwo"]')?.content ?? null,
     user: document.querySelector('meta[name="user-login"]')?.content ?? null,
   }))
   ```
3. **Fullscreen chat, no page attached** — list open tabs with `browser_tabs`, look for a github.com tab (the user was likely just looking at the relevant repo), claim it and read the meta tags as above.
4. **No GitHub tab anywhere** — `gh repo list --limit 20 --json nameWithOwner,description,pushedAt` and match against the request. This only shows repos the user *owns*; if still ambiguous, navigate to `https://github.com/dashboard` and read the "Recent Repositories" sidebar (covers repos they visit but don't own) — or ask the user.

When the cwd is not the repo, pass `-R owner/repo` on **every** gh command — without a local remote, bare `gh pr list` fails. For GitHub Enterprise tabs (hostname is not github.com), prefix commands with `GH_HOST=<hostname>`.

## Reading PRs: `view` and `diff` are different halves

`gh pr view` returns the **conversation** (metadata, reviews, comments). `gh pr diff` returns the **code**. Review and debugging tasks usually need both — do not stop at `view` when the question is about the code:

```bash
gh pr view 411 -R owner/repo --json title,body,state,author,headRefName,reviews,statusCheckRollup,comments
gh pr diff 411 -R owner/repo --name-only   # gauge size first
gh pr diff 411 -R owner/repo               # full raw diff — dense, high-value context for review tasks; pull it in
```

For very large PRs stay with `--name-only`, then read specific files at the head ref.

**Reviewing a PR for a verdict** (is it safe to merge, validating bot/Greptile feedback, running checks locally): follow `references/pr-review.md`. Its two non-negotiables: every local check runs on BOTH the PR head and its merge-base and only the delta counts (repos have pre-existing failures), and you never checkout/stash in the user's clone — fetch plus detached `/tmp` worktrees only, removed when done.

Lists always take `--limit` + `--json` + `--jq`:

```bash
gh pr list -R owner/repo --limit 20 --json number,title,author,headRefName \
  --jq '.[] | "\(.number)\t\(.title)\t\(.author.login)"'
gh issue list -R owner/repo --limit 20 --json number,title,labels
gh release list -R owner/repo --limit 10
gh api repos/owner/repo/tags --jq '.[].name'
```

## GitHub Actions / CI debugging

Full ladder with verified recipes in `references/actions-debugging.md`. Short form:

```bash
gh run list -R owner/repo --status failure --limit 5 --json databaseId,workflowName,headBranch,displayTitle
gh run view <run-id> -R owner/repo --json jobs \
  --jq '.jobs[] | select(.conclusion=="failure") | {job: .name, steps: [.steps[] | select(.conclusion=="failure") | .name]}'
gh run view <run-id> -R owner/repo --log-failed | grep -B 2 -A 12 '##\[error\]'
```

Never dump `--log-failed` raw — it includes the full runner preamble; always filter with grep/tail.

## Writes

Single transparent commands the user can read at the approval prompt:

```bash
gh pr create -R owner/repo --base main --head my-branch --title "…" --body "…"
gh pr comment 411 -R owner/repo --body "…"
gh pr review 411 -R owner/repo --approve            # or --request-changes / --comment, with --body
gh pr merge 411 -R owner/repo --squash --delete-branch
gh pr close 411 -R owner/repo --comment "…"
gh issue create / comment / close                    # same shapes as pr
gh release create v1.2.3 -R owner/repo --title "…" --notes "…"
gh workflow run ci.yml -R owner/repo -f key=value
gh run rerun <run-id> -R owner/repo --failed
gh secret set NAME -R owner/repo < value.txt
gh api -X PATCH repos/owner/repo --raw-field description="…"   # settings without a dedicated subcommand
```

After a significant write (PR created, merged, released), `browser_navigate` to the result so the user sees it.

## Without gh (fallback only)

Reads from a claimed github.com tab — cookie-authenticated, work on private repos:

```js
// Raw PR diff / patch — one fetch, no UI scrolling:
const res = await fetch('https://github.com/owner/repo/pull/411.diff', { credentials: 'include' })
return await res.text()
// Also: …/pull/411.patch, and raw files at https://github.com/owner/repo/raw/<ref>/<path>
```

Writes without gh: drive the normal UI with locators (comment box, merge button, review dialog). Do **not** POST to legacy Rails form endpoints (`/issue_comments`, `/pull/N/merge`, …) — GitHub migrated these surfaces to internal GraphQL during 2025 and the form endpoints are decaying.

## Hard rules

- Never run `gh auth token`; never print tokens or write `GH_TOKEN` into files or env. `gh auth status` output (redacted) is fine.
- Never echo secret values: `gh secret set NAME < file`, not `--body "$SECRET"`.
- Always filter run logs (`grep`/`tail`) and always scope `--json` to needed fields.
- No speculative `querySelector` probing on github.com — construct a URL or use gh; the DOM is the last resort, via locators.
