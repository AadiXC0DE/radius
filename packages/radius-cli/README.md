# Radius CLI

Command-line automation for live Radius browser windows, groups, tabs, and splits.

## Install

The npm package currently supports macOS and requires Node.js 20 or newer.

```sh
npm install --global @sandbox-technologies/radius-cli
```

Radius also bundles this same CLI and can install an app-owned `radius` launcher that
does not require a separate Node.js installation.

## Use

Start Radius, then run commands such as:

```sh
radius doctor
radius window list
radius tab open https://example.com
radius tab open radius://chat/ --project-path /path/to/project-or-worktree
```

Project-aware chat opens use the same project group and workspace metadata as
chats opened from the Radius UI. Relative project paths are resolved from the
CLI process's current working directory.

`radius --version` prints the CLI package version. `radius version` reports the
connected Radius application version.

## Move tabs and groups

Discover stable IDs first, then move an existing tab or an entire group:

```sh
radius space list --json
radius group list --json
radius tab list --json
radius tab move tab_123 --group group_research
radius tab move tab_123 --group group_research --index 0
radius tab move tab_123 --ungrouped
radius tab move tab_123 --space space-work --timeout-ms 60000 --json
radius group move group_research --space space-work --timeout-ms 60000 --json
```

Use IDs returned by the list commands, not names. `--window` selects the source
window and defaults to `RADIUS_WINDOW_ID` when set. The destination group must be
in that window. Choose exactly one of `--group`, `--ungrouped`, or `--space`.
`--index` is a zero-based insertion position within the destination group after
removing the moved tabs; omit it to append. Split panes move together; use
`tab separate` first if the user wants to move just one pane.

Space transfers preserve live tabs, split layouts, and whole-group metadata, and
do not switch the active Space or close the source Space. Transfers are limited
to Spaces in the same Profile. Empty groups cannot be transferred. `space list`
reports `current`, `canMoveTo`, and the live `windowIds` on the source surface;
an unopened destination has no window yet and is prepared during the transfer.

Move receipts (`--json`) include `movedTabIds`. Space receipts also include
`spaceId`, `sourceWindowId`, and `destinationWindowIds`. To place a tab in a group
in another Space, first transfer it, then run `group list --window <destination>`
and `tab move <tab-id> --window <destination> --group <group-id>`. This overrides
the originating `RADIUS_WINDOW_ID`; subsequent commands must use the new window.

Use `--if-workspace-revision <revision>` to reject stale moves. Native rejection
and unavailable resources fail without reporting success. On a timeout, inspect
both windows before retrying: timing out does not cancel an in-flight transfer.
These commands require an app advertising `tabs.move`, `groups.move`, and
`spaces.list` / `spaces.get` in its automation capabilities.

The CLI is released through Release Kit. npm installations update through npm;
app-owned installations update with the Radius application.
