---
name: linear
description: "Read this skill for any Linear task — the user is on a linear.app tab or asks about issues, cycles/sprints, projects, their assigned/active work, what they marked done, an issue's details or history, or updating an issue or a standup from Linear. Linear is a local-first sync-engine app: the authoritative data already lives in the browser's IndexedDB, so read it over CDP rather than scraping the DOM or calling the API. Trigger words: linear, linear.app, issue, cycle, sprint, project, my issues, assigned, mark done/completed, standup, triage, backlog."
---

# Linear — read the local sync store, don't fight the DOM or API

Linear is **local-first**: the live, authoritative data is already in the browser's IndexedDB. For
anything data-complete (lists, dates, history) read that store over CDP. Use the DOM only for small
visible reads and the UI only for writes you can't make otherwise.

## Keywords

- linear, linear.app, issue, `<TEAM>-<n>`, cycle / sprint, project, milestone
- my issues, assigned, active, urgent, backlog, triage
- "what did I mark done", completed on a date, issue history
- update / edit an issue, update standup from Linear

## Do NOT (these all waste budget — they were learned the hard way)

- **Don't call the Linear GraphQL API from the page.** Every route is unusable in-session:
  `client-api.linear.app/graphql` → `401`, `api.linear.app/graphql` → `Failed to fetch`,
  `linear.app/graphql` → serves the app **HTML**, not data.
- **Don't scroll-scrape the issue list.** It's virtualized (IntersectionObserver): setting
  `scrollTop` moves the viewport but does **not** materialize off-screen rows, so DOM extraction is
  empty/partial. Read IndexedDB instead.
- **Don't reach for unsupported eval/facade calls.** In the harness: top-level `document` is
  unavailable (go through `tab.playwright.evaluate(() => …)`); "safe" page eval **hides**
  `indexedDB.databases()` and `localStorage` (this is *why* you use CDP); `tab.playwright.mouse.move`
  and `locator.hover` are not supported (hover-only buttons need `.evaluate(el => el.click())`).
- **Don't over-explore** React fibers / window globals / the minified store bundle. Go straight to
  CDP IndexedDB.
- **Don't return secrets** — read local state but return only derived values, never tokens/cookies.

## Workspace gotcha

The workspace reachable in-session may not be the one in a guessed URL. If `linear.app/<org>/…`
returns an auth error or 404, the working workspace is the one **already loaded in the tab** — read
the active URL with `browser_tabs` and stay on that workspace's `urlKey`.

## Reading data via CDP IndexedDB (the reliable core)

Run inside `browser_run` (it exposes `cdp.send`, `tab.playwright`, `tab.cua`, `sleep`; `globalThis`
persists across cells so you can stash intermediate results).

1. **Find the DB:** `cdp.send('IndexedDB.requestDatabaseNames', {securityOrigin:'https://linear.app'})`
   → a `linear_<hash>` database (the hash is workspace-specific — confirm each run).
2. **List stores/indexes:** `cdp.send('IndexedDB.requestDatabase', {securityOrigin, databaseName})`.
3. **Stores and index names are opaque per-workspace hashes, NOT model names — discover them
   empirically.** Sample a few rows with a small `pageSize` and match the field shape:
   - **Issue**: `id, number, title, stateId, cycleId, projectId, assigneeId, creatorId, priority, createdAt, updatedAt, completedAt` — usually has a `cycleId` index.
   - **IssueHistory**: `id, issueId, actorId, fromStateId, toStateId, createdAt, sourceMetadata` — usually has an `issueId` index.
   - **Cycle**: `id, number, startsAt, endsAt`; **WorkflowState**: states incl. the `Done` state id; **Project**, **User**: `id, name`.
4. **keyRange format gotcha:** the value must be `{type:'string', string: v}` — *not*
   `{type:'string', value:v}` (→ "Can not parse key range"). Pass a valid `indexName` or you get
   "Could not get index".
5. **Records are class instances**, so `requestData` returns remote object handles. Materialize
   fields with `Runtime.callFunctionOn`.

Proven helpers:

```js
const origin = 'https://linear.app';
const db = 'linear_<hash>';                       // from requestDatabaseNames
const sameKey = v => ({ lower:{type:'string',string:v}, upper:{type:'string',string:v}, lowerOpen:false, upperOpen:false });

async function requestAll(store, indexName, keyValue, pageSize = 500) {
  const entries = []; let skip = 0, hasMore = true;
  while (hasMore) {
    const res = await cdp.send('IndexedDB.requestData',
      { securityOrigin: origin, databaseName: db, objectStoreName: store, indexName,
        skipCount: skip, pageSize, keyRange: sameKey(keyValue) });
    entries.push(...(res.objectStoreDataEntries || []));
    hasMore = !!res.hasMore; skip += pageSize;
  }
  return entries;
}
async function scanAll(store, pageSize = 500) {
  const entries = []; let skip = 0, hasMore = true;
  while (hasMore) {
    const res = await cdp.send('IndexedDB.requestData',
      { securityOrigin: origin, databaseName: db, objectStoreName: store, skipCount: skip, pageSize });
    entries.push(...(res.objectStoreDataEntries || []));
    hasMore = !!res.hasMore; skip += pageSize;
  }
  return entries;
}
async function pick(objectId, fields) {
  const fn = `function(){ const o={}; for (const k of ${JSON.stringify(fields)}) o[k]=this[k]; return o; }`;
  const r = await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: fn, returnByValue: true });
  return r.result.value;
}
```

### "Marked done on date D" — use history, not `completedAt`

`completedAt` on the Issue is not "who set it Done, when." The signal is an **IssueHistory**
transition where `actorId === <user>` and `toStateId === <Done state id>`. Bucket the history
`createdAt` (UTC) into the user's **local timezone** before comparing dates:

```js
const localDay = new Intl.DateTimeFormat('en-CA',
  { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, year:'numeric', month:'2-digit', day:'2-digit' }
).format(new Date(h.createdAt));
```

Pipeline: `scanAll(<WorkflowState store>)` to find the Done state id → issues by `cycleId` index →
per-issue history by `issueId` index → keep user transitions into Done → group by local day.

## Navigating the UI (for small reads, or for writes)

- Views live under `linear.app/<workspace>/…`: **My Issues → Assigned**, **Team → Cycle N**, a single
  issue at `…/issue/<TEAM>-<n>`. Identifiers are `<TEAM>-<number>`; anchors render as `a[href*="/issue/"]`.
- The filter picker (Team, Status, Assignee, Cycle, Dates, Project, …) works but is slow — prefer the
  IndexedDB path for completeness.
- **Always verify a write by reading the value back.**

## Recipe: update a Discord #standup from Linear

Recurring task; the user's preference is to **edit the existing #standup message for each day and
append — never post a new message.**

1. Resolve the cycle/dates → gather the user's Done transitions per local day (above).
2. In Discord #standup, find that day's message: `li[id^="chat-messages-<channelId>-<msgId>"]`.
3. Open its editor — the Edit button is **hover-only**: `li.locator('[aria-label="Edit"]').evaluate(el => el.click())`.
4. The composer is a **Slate `[data-slate-editor="true"]` contenteditable**; `.fill()/.click()/.press()`
   are unreliable (timeouts, duplicated text). Reliable routine: focus the editor → select-all + retype
   via CUA (`tab.cua.keypress({key:'a', modifiers:['Meta']})` → `tab.cua.type({text})` →
   `tab.cua.keypress('Enter')`). `cua.keypress` takes a string (`'Enter'`,`'Escape'`) or `{key, modifiers}`.
5. Append under an `Additional completed from Linear:` block; reference each `<TEAM>-<n>`.
6. **Verify** by reading `li.innerText` back: the new IDs are present **and** the old body is not
   duplicated (new-strings-present alone is not sufficient — a prior run produced a duplicate edit).

## Pitfalls → fixes

- `Can not parse key range` → key must be `{type:'string', string:v}`.
- `Could not get index` → wrong/missing `indexName`.
- Empty list extraction → virtualized DOM; use IndexedDB.
- Edit/hover button click times out → it's hover-only; `.evaluate(el => el.click())`.
- Slate edit duplicates/loses text → select-all + CUA retype, then verify no duplication.
