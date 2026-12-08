---
name: radius-project-settings
description: Configure Radius project and worktree behavior through the Project Settings page, `.radius/settings.toml`, and `.radius/settings.local.toml`. Use when changing environment variables or secrets, copied ignored files, Git defaults, setup scripts, named run commands, archive cleanup, or worktree lifecycle behavior.
---

# Radius Project Settings

Configure how Radius prepares a repository, creates worktrees, starts commands, and supplies environment values to terminals and agents.

## Choose the correct settings layer

- Put shared team behavior in `.radius/settings.toml` and commit it.
- Put machine-specific overrides and secrets in `.radius/settings.local.toml`; do not commit or copy it.
- Use the Project Settings page for local changes. Use **Open settings.toml** when changing shared repository behavior.
- Resolve values in this order: Radius defaults, shared settings, then local settings.
- Inspect both files before editing and preserve unrelated keys and comments where possible.

Start files with:

```toml
"$schema" = "https://radiusbrowser.com/schemas/settings.repo.schema.json"
version = 1
```

Never place `environment.secrets` in the shared file.

## Configure environment values

Use shared, non-secret values under `environment.variables`:

```toml
[environment.variables]
NODE_ENV = "development"
DEV_SERVER_PORT = "5180"
```

Use local overrides and secrets only in `.radius/settings.local.toml`:

```toml
[environment.variables]
DEV_SERVER_PORT = "5190"

[environment.secrets]
API_TOKEN = "local-secret"

[environment]
unset = ["INHERITED_VARIABLE_TO_REMOVE"]
```

These values are available to project terminals, setup/run/archive commands, and agent processes.

## Copy ignored files into worktrees

List only regular files that Git considers ignored:

```toml
[files]
include = [
  ".env.local",
  "config/development.json",
  "certificates/*.pem",
]
```

- Do not list tracked files; Git already places them in the worktree.
- Do not list directories, symbolic links, or paths outside the project.
- Radius always excludes `.radius/settings.local.toml`.
- A local `files.include` list replaces the shared list; it does not merge with it.

## Configure Git and worktrees

```toml
[git]
base_ref = "origin/main"
remote = "origin"
delete_branch_on_archive = false
push_auto_setup_remote = true
```

- Omit `base_ref` to let Radius try the remote's symbolic default branch, `<remote>/main`, `<remote>/master`, then `HEAD`.
- Keep `delete_branch_on_archive = false` unless the user explicitly wants successful archive operations to remove local worktree branches.
- Explain that branch deletion is local only; it never deletes the remote branch.
- A failed archive command must leave the worktree and branch available for recovery.

## Configure setup scripts

Use `scripts.setup` for commands that run once after Radius creates a new worktree:

```toml
[scripts]
setup = "pnpm install --frozen-lockfile"
```

Setup runs in the background from the new worktree directory. It does not run when reopening an existing worktree.

For a workspace layout, use Radius-provided variables and the CLI:

```toml
[scripts]
setup = """
pnpm install --frozen-lockfile

radius group rename "$RADIUS_GROUP_ID" "Development"
terminal="$(radius tab open "radius://terminal" --project-path "$RADIUS_WORKSPACE_PATH" --right-of "$RADIUS_TAB_ID" --size 50%)"
radius tab open "http://localhost:3000" --below "$terminal" --size 40%
"""
```

When setup becomes substantial, place it in a repository script such as `scripts/setup-worktree.sh`, make it fail fast, test it directly, and set `scripts.setup` to invoke that file.

Setup scripts receive `RADIUS_WINDOW_ID`, `RADIUS_GROUP_ID`, `RADIUS_TAB_ID`, `RADIUS_PROJECT_ROOT`, `RADIUS_WORKSPACE_PATH`, `RADIUS_WORKSPACE_NAME`, and `RADIUS_DEFAULT_BRANCH`.

## Configure named run and archive commands

```toml
[scripts]
archive = "pnpm run cleanup"

[scripts.run.dev]
name = "Development server"
command = "pnpm dev"

[scripts.run.test]
name = "Tests"
command = "pnpm test"
```

- Named run commands appear in a project terminal's **Run…** menu.
- The table name after `scripts.run` is the stable command ID.
- Hide a shared command locally with `hide = true` under the same `scripts.run.<id>` table.
- Run archive commands from the worktree directory before removal; treat a non-zero exit as a blocker.

## Apply changes safely

1. Determine whether the change is shared or machine-specific.
2. Read the existing target file and the other layer before editing.
3. Preserve `version = 1` and add the schema URL if absent.
4. Keep secrets local and avoid printing secret values.
5. Validate TOML syntax and review the resulting effective behavior.
6. Explain whether the change affects existing worktrees immediately or only future worktree creation.

## Source of truth

Use the current Radius project-settings documentation for version-specific details:

- `https://radiusbrowser.com/docs/project-settings/overview`
- `https://radiusbrowser.com/docs/project-settings/setup-scripts`
- `https://radiusbrowser.com/docs/project-settings/environment-and-files`
- `https://radiusbrowser.com/docs/project-settings/git-and-worktrees`
- `https://radiusbrowser.com/docs/project-settings/run-and-archive-scripts`
- `https://radiusbrowser.com/docs/project-settings/file-reference`
