# GitHub URL Cookbook

GitHub's URL space is regular and deep-linkable. One `browser_navigate` to a constructed URL replaces multi-step click/observe navigation. `{o}/{r}` = owner/repo.

## Repos & code

| URL | Lands on |
| --- | --- |
| `github.com/{o}/{r}/tree/{ref}/{path}` | Directory at any branch/tag/SHA |
| `github.com/{o}/{r}/blob/{ref}/{path}` | File view (`#L10-L20` highlights lines) |
| `github.com/{o}/{r}/raw/{ref}/{path}` | Raw file contents (fetchable) |
| `github.com/{o}/{r}/blame/{ref}/{path}` | Blame view |
| `github.com/{o}/{r}/commits/{ref}/{path}` | History of a file/dir/branch |
| `github.com/{o}/{r}/compare/{base}...{head}` | Diff between refs (`{user}:{branch}` for forks) |
| `github.com/{o}/{r}/branches/active` | Recently pushed branches |
| `github.com/{o}/{r}/tags` / `…/releases` | Tags / releases |
| `github.com/search?q={q}&type=code` | Global search (`type=` code, repositories, issues, pullrequests) |

## Pull requests

| URL | Lands on |
| --- | --- |
| `github.com/{o}/{r}/pulls?q={qualifiers}` | Filtered PR list |
| `github.com/{o}/{r}/pull/{n}/files` | Files-changed tab |
| `github.com/{o}/{r}/pull/{n}/checks` | CI checks tab |
| `github.com/{o}/{r}/pull/{n}.diff` / `.patch` | Raw diff/patch (fetchable, cookie-authed) |
| `github.com/{o}/{r}/compare/{base}...{head}?expand=1` | **Pre-opened PR creation form** (`&title=…&body=…` pre-fill) |
| `github.com/pulls` | Cross-repo: my PRs (`/pulls/review-requested`, `/pulls/mentioned`) |

Search qualifiers compose in `q=` (URL-encode spaces as `+`): `is:pr is:open author:@me review-requested:@me label:bug base:main head:feature involves:{user} sort:updated-desc`.

## Issues

| URL | Lands on |
| --- | --- |
| `github.com/{o}/{r}/issues?q={qualifiers}` | Filtered issue list |
| `github.com/{o}/{r}/issues/new?title=…&body=…&labels=a,b&assignees=x&template=y.md` | **Pre-filled new issue form** |

## Actions

| URL | Lands on |
| --- | --- |
| `github.com/{o}/{r}/actions` | All runs |
| `github.com/{o}/{r}/actions?query=is%3Afailure+branch%3Amain` | Filtered runs (is:, branch:, actor:, event:, workflow:) |
| `github.com/{o}/{r}/actions/workflows/{file}.yml` | Runs of one workflow |
| `github.com/{o}/{r}/actions/runs/{run-id}` | Run summary (`/job/{job-id}` for one job's log view) |

## Settings (no API coverage for some of these — UI is the way)

| URL | Lands on |
| --- | --- |
| `github.com/{o}/{r}/settings` | Repo settings home |
| `github.com/{o}/{r}/settings/secrets/actions` | Actions secrets |
| `github.com/{o}/{r}/settings/branches` | Branch protection |
| `github.com/{o}/{r}/settings/actions` | Actions permissions |
| `github.com/{o}/{r}/settings/collaboration` | Collaborators & teams |
| `github.com/settings/tokens` | User PATs |
| `github.com/settings/repositories` | User's repo list |

## User context

| URL | Lands on |
| --- | --- |
| `github.com/dashboard` | Home; "Recent Repositories" sidebar = repos the user actually visits |
| `github.com/{user}?tab=repositories&sort=pushed` | A user's repos, most recently pushed first |
| `github.com/notifications?query=is%3Aunread` | Notifications |
| `gist.github.com/{user}` | Gists |
