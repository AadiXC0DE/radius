# Cookie endpoint catalog

All calls are same-origin `https://www.figma.com/...` from a figma.com tab and ride the user's
session cookies. The `figmaApi` helper in `../SKILL.md` wraps the common ones; for anything else use
`figmaApi.raw('/api/...')` (GET) or `figmaApi.post('/api/...', body)`. Responses are wrapped in a
`{ meta: ... }` envelope unless noted.

## Confirmed reads

### Identity / session
- `GET /api/user/state` → `{ meta: { team_users: [{ id, team_id, user_id, design_paid_status }] } }`.
  Canonical "am I logged in" probe. Helper: `whoami()`.
- `GET /api/user/plans`, `/api/user/flags`, `/api/user/flag/{flag}` — plan + feature-flag state.

### File browsing / search
- `GET /api/recent_files` → `{ meta: { recent_files: [{ key, name, editor_type, edit_url, team_id,
  folder_id, thumbnail_guid }] } }`. ~30–40 most-recent files. Helper: `recents()`.
- `GET /api/search/file_browser_preview?query=<q>` → `{ meta: [...] }` file typeahead. Helper:
  `search(q)`.
- `GET /api/folders/{folder_id}` → folder contents.

### Per-file
- `GET /api/file_metadata/{key}` → **richest single read**: `file_id, file_key, name, can_edit,
  current_team_user, team, shared_fonts, feature_flags`, and **`realtime_token` inline**. Helper:
  `fileMetadata(key)`.
- `GET /api/files/{key}` → file record (`creator_id, updated_at, …`). Helper: `raw('/api/files/'+key)`.
- `GET /api/files/{key}/realtime_token` → `{ meta: { realtime_token } }` (also inline in
  `file_metadata`). The multiplayer-WS credential — by itself it does NOT give you the doc tree over
  HTTP, so there's no helper for it; `raw('/api/files/'+key+'/realtime_token')` if ever needed.
- `GET /file/{key}/thumbnail?node-id={dash-form}` → a finished rendered image (webp) for the node
  (omit `node-id` for the whole-file thumbnail). The `get_screenshot` equivalent and the **only**
  render path that works with cookies. Helper: `thumbnailUrl(key, nodeId)` — it returns the URL;
  `browser_navigate` to it and `tab.screenshot()` once. Do NOT fetch the bytes as base64.
  ⚠️ `POST /file/{key}/image/batch` does **not** work here: it needs image **sha1s**, not node-ids,
  and 400s with "Missing required parameter sha1s". Don't call it.
- `GET /api/files/{key}/view` — registers a view (telemetry-ish).

### Design system / tokens (published library only)
- `GET /api/design_systems/library/{key}/published_and_moved_components` → `{ meta: { components,
  state_groups, files, move_remappings } }`. The `search_design_system` equivalent. Helper:
  `searchDesignSystem(key)`. **Published** content only — local/unpublished variables are WS-only.
- `/api/design_systems/{key}`, `/api/design_systems/libraries_by_library_keys`,
  `/components_state_groups` — POST lookups (bare GET 404s); body shapes not yet captured.

### Comments
- `GET /api/file/{key}/comments[?max_comments=N]` → `{ meta: [...] }`. Note singular **file**, file
  **key**. Helper: `comments(key)`. POST to the same path to add (see `writes.md`).

### Versions
- `GET /api/versions/{key}?page_size=200` → `{ meta: { versions: [...] } }`. Helper: `versions(key)`.

## What is NOT here (and why)

| Want | Why not REST | Get it via |
|---|---|---|
| Full node tree | streams over multiplayer WS (binary kiwi) | layers panel / per-node inspect (approx) — `dev-mode-read.md` |
| Exact per-node specs | inspect is computed client-side | open the node, read its inspect/properties panel — `dev-mode-read.md` |
| **Local** (unpublished) variables | live in the doc, WS-only | inspect panel shows bound variable *names* (approx) |
| Editing the design | Plugin-API-only | not available — this skill reads; it does not edit |

## Route gotchas

- Internal `/api/*` ≠ public `api.figma.com/v1`. The real paths are `/api/file_metadata/{key}`,
  `/api/versions/{key}`, `/api/file/{key}/comments` (singular). Sub-paths like
  `/api/files/{key}/versions`, `/comments`, `/metadata` **404**.
- Some `/api/design_systems/*` and `/api/resources` routes are POST or 202-async — a bare GET 404s
  even though the app uses them. Capture the real request with `browser_observe` / the network panel
  before assuming a shape.
- `/api/resources?...resource_type=plugin...` is the community plugin browser, not a file's
  dev-resources.
- Don't guess routes. Either call a confirmed one above, or trigger the app action with the network
  panel open and read the real request, then add it via `figmaApi.raw()` / `.post()`.
