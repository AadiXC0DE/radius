---
name: radius-cli
description: Operate and automate Radius Browser with the `radius` CLI. Use when listing, opening, navigating, focusing, closing, splitting, separating, grouping, moving tabs between groups, moving tabs or groups between Spaces, or waiting for tabs; inspecting windows or app status; consuming workspace events; writing setup scripts; selecting among multiple Radius instances; diagnosing CLI errors and installation problems; or when asked to do anything on another of the user's Macs (Mac mini, Mac Studio, a remote or cloud Mac), which is done by moving the session with switch_workspace, not with ssh.
---

# Radius CLI

Use the `radius` command to inspect and change the live Radius workspace. Prefer machine-readable output and stable `window_...`, `group_...`, and `tab_...` IDs when acting programmatically.

## Work on a Cloud Mac or another Mac: move the session, do not ssh

Radius provides its own managed, on-demand **Radius Cloud Macs** (hosted macOS VMs) and also supports the person's own SSH Macs (Mac mini, Mac Studio). When the person asks for a cloud Mac, Mac VM, cloud VM, remote sandbox, or work on another of their Macs ("move to a cloud VM", "spin up a Cloud Mac", "open a worktree on my Mac Studio", "run the tests on the mini"), do not do it from here with `ssh`, `scp`, `rsync`, `radius --on` or `radius machine`. Call the `switch_workspace` tool (Claude Code: `mcp__radius_workspace__switch_workspace`) first:

- **Radius Cloud Macs:** Always refer to them as "Cloud Mac" or "Radius Cloud Mac" (never "xnu" or "xnulinux", and never confuse a personal `~/.ssh/config` host like `xnu` with a Radius Cloud Mac). Pass `machine: "Cloud Mac"` to reuse/wake an existing Cloud Mac or spin up a new one on demand, or `machine: "New Cloud Mac"` to spin up a fresh one. Use Cloud Macs for cloud/VM requests, isolated/disposable macOS work, or tasks that keep running while the laptop sleeps; Radius syncs memory and transcripts automatically and shows the Cloud Mac desktop live in-chat. If no Radius Cloud Mac option is listed in `switch_workspace`, say Radius Cloud Macs are not enabled in this session rather than offering unrelated SSH hosts.
- **Personal SSH Macs:** Its description also lists personal Macs added to Radius and hosts from `~/.ssh/config`. Pick one only when the person names that machine or asks for work already living there. Give `path` when you know the folder there; leave it out to start in that Mac's home folder and look around.
- After the tool says the move is scheduled, end the reply. The conversation continues on that Mac by itself, and your file and shell tools run there. Move back with `machine: "local"`.
- Personal SSH Macs need nothing installed beforehand: Radius puts its pinned agent runtime there over ssh on the first move (ssh key login required; if ssh asks for a password, give the person the command the tool prints and stop).
- `radius --on <mac> …` drives the Radius app on that Mac (its windows, tabs and chats) and needs that app running there. Use it only for that, never to do the work itself.
- No `switch_workspace` tool in this session means working on other Macs is off: say it is in Radius Settings, AI, Other Macs.

## Start safely

1. Confirm the command and connection when needed:

   ```bash
   command -v radius
   radius --version
   radius doctor --json
   radius app status --json
   ```

2. Reuse Radius-provided context instead of guessing:

   - `RADIUS_INSTANCE_ID`: Radius instance that launched the agent or terminal.
   - `RADIUS_WINDOW_ID`: current Radius window.
   - `RADIUS_GROUP_ID`: current group when available.
   - `RADIUS_TAB_ID`: invoking or attached tab.
   - `RADIUS_PROJECT_ROOT`: source repository.
   - `RADIUS_WORKSPACE_PATH`: active project or worktree path.
   - `RADIUS_WORKSPACE_NAME`: active workspace name.
   - `RADIUS_DEFAULT_BRANCH`: effective project base ref.

3. Inspect before mutating. Use `--json` whenever another command or program consumes the result.
4. Preserve the user's focus and layout unless the request explicitly requires changing them. Prefer `--background` for supporting tabs.
5. Save every returned ID that later commands need.

## Inspect resources

```bash
radius window list --json
radius window get "$RADIUS_WINDOW_ID" --json

radius group list --window "$RADIUS_WINDOW_ID" --json
radius group get <group-id> --json
radius group show <group-id> --json

radius tab list --window "$RADIUS_WINDOW_ID" --json
radius tab list --group <group-id> --json
radius tab get "$RADIUS_TAB_ID" --json
```

## Open and navigate tabs

Open ordinary tabs:

```bash
page="$(radius tab open "https://example.com" --background)"
terminal="$(radius tab open "radius://terminal" \
  --project-path "$RADIUS_WORKSPACE_PATH" \
  --background)"
chat="$(radius tab open "radius://chat/" \
  --project-path "$RADIUS_WORKSPACE_PATH" \
  --background)"
```

Pass `--project-path` for project-aware pages such as `radius://chat/`, `radius://terminal`, and `radius://diffs`. Do not encode filesystem paths in their URLs.

Navigate, focus, close, or wait for an existing tab:

```bash
radius tab navigate "$page" "https://example.com/dashboard"
radius tab focus "$page"
radius tab close "$page"
radius tab wait "$page" --load --timeout-ms 30000
radius tab wait "$page" --url "/dashboard" --timeout-ms 30000
```

Use `tab focus` only when foregrounding the tab is part of the user's request.

## Create and manage groups

Create a group around an existing tab, then add tabs to it:

```bash
first="$(RADIUS_GROUP_ID= radius tab open "https://example.com" --background)"
group="$(radius group create "Research" --tab "$first")"
second="$(radius tab open "https://developer.mozilla.org" --group "$group" --background)"
radius group show "$group" --json
```

Clearing `RADIUS_GROUP_ID` for the first command avoids implicitly opening it in the current group. If the anchor belongs to a split, `group create` moves the complete split as one collection.

Rename an explicitly selected group with:

```bash
radius group rename "$group" "Web research"
```

## Move tabs between groups and Spaces

Only move existing tabs when the user asks to rearrange them. Discover IDs first:

```bash
radius space list --json
radius group list --window "$RADIUS_WINDOW_ID" --json
radius tab move <tab-id> --group <destination-group-id> --json
radius tab move <tab-id> --group <destination-group-id> --index 0 --json
radius tab move <tab-id> --ungrouped --json
radius tab move <tab-id> --space <destination-space-id> --timeout-ms 60000 --json
radius group move <group-id> --space <destination-space-id> --timeout-ms 60000 --json
```

Use exact IDs, not names. `--window` is always the source window. Choose one
destination per command. Groups must be in the source window; Spaces must share
its Profile (`canMoveTo: true` in `space list`). Empty groups cannot move between
Spaces. Group moves retain their metadata. Split panes always move together;
separate first only if the user requested moving an individual pane.

`--index` is zero-based within the destination group after excluding the moved
tabs, defaulting to append. Moves never switch the active Space. Receipts list
all `movedTabIds`; Space moves also return `destinationWindowIds`. For subsequent
commands, explicitly pass the destination `--window` to override the original
`RADIUS_WINDOW_ID`. To move into a group in another Space, transfer first, list
groups in the returned destination window, then move into the selected group.

Use `--if-workspace-revision` when appropriate. On a timeout inspect source and
destination before retrying: the transfer may still finish.

## Arrange split layouts

Open a new tab beside an existing tab:

```bash
preview="$(radius tab open "https://example.com" \
  --right-of "$RADIUS_TAB_ID" \
  --size 40% \
  --keep-anchor-active)"
```

Use exactly one placement option: `--left-of`, `--right-of`, `--above`, or `--below`.

Combine existing tabs:

```bash
radius tab split "$RADIUS_TAB_ID" --right "$preview" --size 40% --keep-anchor-active
```

Add `--move-between-groups` only when the user authorized moving a tab out of another group. Separate a pane with `radius tab separate <tab-id>`.

## Handle concurrency and failures

- Use `--if-workspace-revision <revision>` when a mutation must apply to the exact state previously inspected.
- On `REVISION_CONFLICT`, re-read the workspace and decide again; do not retry stale mutations blindly.
- Branch on process exit status or structured `error.code`, never on human-readable message text.
- Common failures include `RADIUS_NOT_RUNNING`, `INSTANCE_AMBIGUOUS`, `WINDOW_NOT_FOUND`, `GROUP_NOT_FOUND`, `TAB_NOT_FOUND`, `INVALID_SPLIT`, `COMMAND_TIMEOUT`, and `INVALID_REQUEST`.
- Exit statuses are: `0` success, `1` runtime failure, `2` invalid command, `3` missing resource, `4` conflict, and `5` connection or instance-selection failure.

## Select an instance

Radius-launched terminals and agents normally target their originating instance automatically. If an external terminal has multiple instances, inspect them and pass an explicit selector:

```bash
radius doctor --json
radius tab list --instance <instance-id-or-channel> --json
```

On macOS, `radius app status --launch --timeout-ms 15000` can start Radius on demand.

## Observe events

Use the experimental, read-only JSON Lines stream for automation hooks:

```bash
radius events
radius events --window "$RADIUS_WINDOW_ID"
radius events --group <group-id>
```

Expect initial `workspace.snapshot` events followed by `command.started`, `command.finished`, `command.failed`, `window.ready`, and `workspace.changed` events. Events describe changes after they happen; they cannot intercept or cancel them, and Radius does not retain a historical event log.

## Troubleshoot installation

- Prefer the CLI bundled with Radius.
- If `radius` is missing, confirm `$HOME/.local/bin` is on `PATH`, use **Radius → Repair Terminal Command…**, and open a new terminal.
- Use `command -v radius` to detect a different executable shadowing the app-managed command.
- The standalone package requires macOS and Node.js 20 or newer: `npm install --global @sandbox-technologies/radius-cli`.

## Source of truth

Use `radius --help` and the current documentation for version-specific behavior:

- `https://radiusbrowser.com/docs/radius-cli/tabs`
- `https://radiusbrowser.com/docs/radius-cli/groups`
- `https://radiusbrowser.com/docs/radius-cli/commands`
- `https://radiusbrowser.com/docs/radius-cli/errors-and-exit-codes`
- `https://radiusbrowser.com/docs/radius-cli/troubleshooting`
- `https://radiusbrowser.com/docs/radius-cli/events`
- `https://radiusbrowser.com/docs/radius-cli/multiple-instances`
