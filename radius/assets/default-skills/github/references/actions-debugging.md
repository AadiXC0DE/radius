# Debugging GitHub Actions

The ladder below goes from "which run failed" to root cause without ever scrolling the Actions UI. All commands verified against gh ≥ 2.86. Add `-R owner/repo` when the cwd is not the repo.

## 1. Find the failing run

```bash
gh run list --status failure --limit 5 --json databaseId,workflowName,headBranch,displayTitle,createdAt
# scope: --branch main, --workflow ci.yml, --user someone, --event pull_request
```

For a PR's checks specifically: `gh pr checks 411 --json name,state,link` — links contain the run/job ids.

## 2. Which job and step failed

```bash
gh run view <run-id> --json jobs \
  --jq '.jobs[] | select(.conclusion=="failure") | {job: .name, failedSteps: [.steps[] | select(.conclusion=="failure") | .name]}'
```

## 3. Read the failure, not the whole log

```bash
gh run view <run-id> --log-failed | grep -B 2 -A 12 '##\[error\]'
```

- `--log-failed` prints the **entire log of each failed job**, including ~40 lines of runner preamble — never dump it unfiltered.
- `##[error]` marks failure annotations; `##[group]`/`##[endgroup]` delimit step sections; lines are prefixed `job<TAB>step<TAB>timestamp`.
- Steps from composite/reusable actions may show as `UNKNOWN STEP` — fall back to grepping for the step name from stage 2, or the test/tool name.
- If `##[error]` finds nothing (process died without annotating), take the tail instead: `gh run view <run-id> --log-failed | tail -80`.

## 4. Wider context when the log isn't enough

```bash
gh run view <run-id> --json jobs --jq '.jobs[].steps[] | "\(.conclusion)\t\(.name)"'   # all steps, spot where it stopped
cat .github/workflows/<file>.yml          # attached project — read the workflow definition
gh api repos/{o}/{r}/contents/.github/workflows/<file>.yml --jq .content | base64 -d   # no local checkout
gh run download <run-id> --dir /tmp/artifacts   # test reports, coverage, built outputs
```

## 5. Act

```bash
gh run rerun <run-id> --failed     # re-run only failed jobs
gh run cancel <run-id>
gh workflow run <file>.yml -f key=value [--ref branch]   # dispatch; then: gh run watch <new-run-id>
```

## "Is it flaky?" — classify, don't count

A failure rate is not an answer. Sample the logs of several failures per workflow and classify each red pattern before reporting:

- **Deterministically broken** — same error every run (bad dep, 404, broken config). Not flaky; fix or silence it.
- **Trigger noise** — the workflow fires on events it can't handle (e.g. a comment-command workflow erroring on unknown commands). A workflow bug, not a test problem.
- **Regression + fix** — failures that stop after a later commit. History, not flakiness.
- **Actually intermittent** — same commit/inputs, different outcomes. Only this one is flaky.

Aggregate with `gh run list --created '>=<date>' --limit 300 --json workflowName,conclusion --jq 'group_by(.workflowName)…'`, then sample `--log-failed` per failing workflow to assign a class.

## Browser fallback (no gh)

Navigate to `github.com/{o}/{r}/actions?query=is%3Afailure` → run → failed job; the job page auto-scrolls to the failed step. Raw log: gear icon → "View raw logs" (a cookie-authed blob URL whose text can be fetched from the claimed tab). Prefer the gh path whenever available — it is one command instead of several page loads.
