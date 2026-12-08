# Reviewing a Pull Request

The cardinal rule: **every local check is a delta between the PR head and its base**. A failing test or type error means nothing by itself — it only counts against the PR if it does NOT reproduce on the base commit. Reporting raw failures without a baseline is the #1 way reviews go wrong in repos that have pre-existing failures.

Second rule: **never mutate the user's checkout**. No `checkout`, `switch`, `stash`, or branch creation in their repo — they may have a dirty tree on an unrelated branch. `git fetch` is safe (it never touches the working tree); everything else happens in throwaway worktrees under `/tmp`.

## 1. Gather (pure gh — no checkout needed)

```bash
gh pr view N -R o/r --json title,state,author,baseRefName,headRefName,mergeable,mergeStateStatus,statusCheckRollup,url
# Bot reviews (Greptile, Seer, …) are top-level comments — select by author, never dump all
# comment bodies raw (Vercel's comment is several KB of base64):
gh pr view N -R o/r --json comments --jq '.comments[] | select(.author.login=="greptile-apps") | .body'
gh api repos/o/r/pulls/N/comments --jq '.[] | {path, line, author: .user.login, body}'   # inline review comments
gh pr diff N -R o/r --name-only
gh pr diff N -R o/r > /tmp/prN.diff
```

## 2. Review the logic — mergeability is not a review

"Mergeable + CI green + delta-zero tests" only proves the PR doesn't break *covered, pre-existing* behavior. It says nothing about whether the change itself is correct — for behavior-changing PRs, the new behavior usually has no baseline coverage at all. The logic pass is mandatory and happens BEFORE validation:

1. **Turn the PR's claims into obligations.** Every claim in the description ("verbatim move", "this deps change is safe", "dedupes N call sites preserving semantics") is something to verify, not context to repeat back in the verdict.
2. **Isolate the real changes.** For extraction/move refactors, never eyeball:
   ```bash
   git diff --color-moved=dimmed-zebra --color=always <base-sha>...<pr-sha> -- path | less -R   # moved lines render dim
   ```
   Every NON-dimmed line is a semantic change — review 100% of them. For behavior PRs, read every hunk and trace each changed path to its call sites: who calls this, and what changes for them?
3. **Interrogate deliberate behavior changes** — both those the PR flags and any found in step 2: edge cases, error paths, ordering/async, state invariants. When the PR asserts equivalence ("the setter is referentially stable so memoization is unchanged"), hunt for the input where it wouldn't hold before accepting it.
4. **Enumerate what you checked.** The verdict must list the semantic changes found and why each is correct — never a bare "no blockers found". If everything outside moves is unchanged, state that as a *verified* result ("N non-moved lines, each reviewed: …").

Work from `/tmp/prN.diff`; open full files only when you need surrounding context (`git show <pr-sha>:path` after the fetch below — do not re-dump whole files into context repeatedly). Tests in step 3 are evidence for the claims above, not a substitute for reading the code.

## 3. Local validation in throwaway worktrees

Only possible when a local clone exists (attached project, or a known checkout). If there is none, stop after step 2 and say local validation was skipped — do not clone a large repo for this unless asked.

```bash
cd <local-clone>                       # dirty tree / wrong branch is fine; we never touch it
git fetch origin <baseRefName> "pull/N/head"
PR_SHA=$(git rev-parse FETCH_HEAD)
BASE_SHA=$(git merge-base origin/<baseRefName> "$PR_SHA")   # merge-base, not branch tip

git worktree add --detach /tmp/pr-review-N      "$PR_SHA"
git worktree add --detach /tmp/pr-review-N-base "$BASE_SHA"
```

Use `baseRefName` from step 1 — PRs do not always target main.

**Stale base check**: if `BASE_SHA` is behind the base branch tip (`git log --oneline $BASE_SHA..origin/<baseRefName> | head`), check whether the advanced commits overlap the PR's files (`git diff --name-only $BASE_SHA origin/<baseRefName>` intersected with the PR's `--name-only` list) and confirm a clean merge with `git merge-tree origin/<baseRefName> $PR_SHA`. No overlap + clean merge-tree → note it as a minor caveat; overlap → also validate against a merge of the PR onto current tip, not just the merge-base.

**Dependencies** (node_modules is not in git):

- First check whether the PR touches dependency manifests: `grep -E 'package(-lock)?\.json|pnpm-lock|yarn.lock' /tmp/prN.diff`. If it does, symlinked deps are invalid — install fresh in the worktree, or skip dependency-bound checks and disclose.
- Otherwise symlink from the real checkout — the **root AND every workspace package you will run anything from or that the build reaches** (in a pnpm monorepo, a missing `packages/x/node_modules` produces hundreds of phantom "Cannot find module" TS errors that look like PR breakage):
  ```bash
  for d in . radius packages/*; do
    [ -d "<local-clone>/$d/node_modules" ] && ln -s "<local-clone>/$d/node_modules" "/tmp/pr-review-N/$d/node_modules"
  done
  ```
  (repeat for the base worktree)
- Submodules are not initialized in a fresh worktree; init only if a check needs them, else note the gap.

**Run every check twice and diff the outputs** — same command, both worktrees, from the correct package dir (e.g. `radius/`, not the repo root):

```bash
(cd /tmp/pr-review-N/radius      && pnpm exec tsc -p tsconfig.web.json --noEmit --pretty false) > /tmp/prN-head.tsc 2>&1
(cd /tmp/pr-review-N-base/radius && pnpm exec tsc -p tsconfig.web.json --noEmit --pretty false) > /tmp/prN-base.tsc 2>&1
diff /tmp/prN-base.tsc /tmp/prN-head.tsc    # only NEW lines on the head side count against the PR
```

Scope checks to the blast radius: lint the touched files, typecheck the affected tsconfig, run the test suites covering the touched paths (plus any test files the PR itself modifies). Full suite only if the user asks.

## 4. Cleanup — always, including after failures

```bash
git worktree remove --force /tmp/pr-review-N /tmp/pr-review-N-base
```

If you fetched into a named ref instead of FETCH_HEAD, delete it (`git update-ref -d ...`). Sweep scratch files too (`rm -f /tmp/prN*`). Leave the user's checkout exactly as found.

## 5. Verdict

Structure the report as:

1. **Verdict first** (safe / not safe / safe-with-caveats) with the one-line reason.
2. CI + mergeability state from GitHub.
3. Bot findings (Greptile etc.) and whether you independently confirmed or refuted each substantive one.
4. Your own logic review: the semantic changes enumerated in step 2 with a correctness argument for each, tagged file:line — never a bare "no blockers found".
5. Validation table: check | base result | head result | delta.
6. Explicit caveats: every check you skipped (no local clone, deps changed, no live smoke test) — skipped checks are findings, not omissions to hide.
