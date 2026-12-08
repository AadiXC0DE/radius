---
name: figma
description: "Read this skill whenever the task involves Figma — the user shares a figma.com URL, asks to implement/pull a design into code, replicate a frame/group/layer, get context from a brand book or design system, read design specs/tokens, find layers, or read comments/version history. You operate the user's already-logged-in Figma browser session (cookies + the live editor) — no PAT, no OAuth, no connect/login flow, no plugin. Trigger words: figma, figma.com, design context, design tokens, design system, brand book, component specs, design-to-code, replicate this frame, frame, layer, mockup, dev mode."
---

# Figma — operate the user's logged-in browser session

No token, no OAuth, no "connect Figma", no plugin. You are inside the user's real, already-authed
Figma tab and you can **both read and drive the editor**. Three things you can do well:

- **Read structured data over cookies** — identity, file search/resolve, metadata, **published**
  design-system components + variables/tokens, comments, versions, a finished node render.
- **Drive the editor** — select a node, run Figma's own menu/shortcut actions (select, zoom, copy,
  export), and read back what the editor shows (specs, panel text, a clean render).
- **Get design context for code** — render + per-node specs + published tokens is enough to
  faithfully replicate a frame, a group, or a brand/design-system surface in code.

**The one honest boundary:** Figma's complete machine-readable scene graph and its **local**
(unpublished) variables stream over a binary multiplayer WebSocket, and writing nodes onto the canvas
needs the Plugin API. Those two are not reachable from the browser surface. You don't get an
exhaustive node-by-node JSON dump, and you don't programmatically draw new nodes. Everything else in
the use cases above, you can do. Say where structure is approximate; don't fake a full tree.

## Execution model — read this once, it's the thing people get wrong

A `browser_run` body runs in an **isolated Node VM**, not in the page. So inside a `browser_run`:

- `window`, `document`, `location` **do not exist** — touching them throws. (This is the #1 bug in
  older versions of this skill.)
- `fetch` **does** exist and is a facade that runs in the page with the user's cookies — so
  same-origin `fetch('https://www.figma.com/api/…', { credentials: 'include' })` is authed (SSO/SAML
  included). This is your cookie-read channel.
- `globalThis` **persists across `browser_run` calls** — set a helper or cache once, reuse it next
  call. Use this; don't re-paste helpers every cell.
- To touch the **page** (its DOM *and* Figma's live editor globals) use **`pageEval`** below, which
  runs in the page **main world** via CDP. `tab.observe()` / `browser_observe` give panel text;
  `tab.screenshot()` gives one downscaled image.

> Trap: `tab.playwright.evaluate(fn)` runs in an **isolated world** — it can read the DOM but
> `window.App` / `window._fullscreen_` are **undefined** there. For Figma's editor globals you must
> use `pageEval` (CDP main world), not playwright.evaluate.

## Step 1 — install helpers once (persistent VM)

On the **first** `browser_run` of a Figma task, install both helpers onto `globalThis`. On later
calls, just check `globalThis.figmaApi` exists and call it — don't paste again.

```js
if (!globalThis.pageEval) {
  // pageEval(expr): run an expression string in the PAGE MAIN WORLD.
  // Reaches both the DOM (document, location, querySelectorAll) and Figma's editor
  // globals (window.App.triggerAction, window._fullscreen_). Returns the value; throws on page error.
  globalThis.pageEval = async (expr) => {
    const r = await tab.cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'pageEval error');
    return r.result?.value;
  };
}
if (!globalThis.figmaApi) {
  // figmaApi: cookie-authed reads via the page-proxying fetch facade. No document/location here.
  const base = 'https://www.figma.com';
  async function req(method, path, body) {
    const init = { method, credentials: 'include', headers: { accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const r = await fetch(base + path, init);
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${(typeof data === 'string' ? data : JSON.stringify(data)).slice(0, 200)}`);
    return data;
  }
  const get = (p) => req('GET', p);
  // figma.com/design|file/:key/:name?node-id=1-23 -> { key, nodeId: "1:23" }  (pass the URL in; don't read location)
  function parseUrl(u) {
    const k = String(u).match(/figma\.com\/(?:design|file|board|slides|proto)\/([A-Za-z0-9]+)/);
    const n = String(u).match(/[?&]node-id=([0-9]+-[0-9]+|[0-9]+:[0-9]+)/);
    return { key: k ? k[1] : null, nodeId: n ? n[1].replace('-', ':') : null };
  }
  const dash = (id) => String(id).replace(':', '-'); // thumbnail URL wants "1-23", not "1:23"
  globalThis.figmaApi = {
    parseUrl, raw: get, post: (p, b) => req('POST', p, b ?? {}),
    whoami: () => get('/api/user/state').then(r => r.meta ?? r),
    recents: () => get('/api/recent_files').then(r => r.meta?.recent_files ?? r.meta ?? []),
    search: (q) => get('/api/search/file_browser_preview?query=' + encodeURIComponent(q)).then(r => r.meta ?? r),
    fileMetadata: (key) => get('/api/file_metadata/' + key).then(r => r.meta ?? r),
    comments: (key, max = 100) => get('/api/file/' + key + '/comments?max_comments=' + max).then(r => r.meta ?? r),
    versions: (key, n = 200) => get('/api/versions/' + key + '?page_size=' + n).then(r => r.meta?.versions ?? r.meta ?? r),
    searchDesignSystem: (libraryKey) => get('/api/design_systems/library/' + libraryKey + '/published_and_moved_components').then(r => r.meta ?? r),
    // A finished node image (webp). NAVIGATE to this URL and screenshot ONCE — never fetch the bytes
    // and read them as base64 (that overflows the window). Omit nodeId for the whole-file thumbnail.
    thumbnailUrl: (key, nodeId) => base + '/file/' + key + '/thumbnail' + (nodeId ? '?node-id=' + dash(nodeId) : ''),
  };
}
return await globalThis.figmaApi.whoami(); // { team_users: [...] } when logged in
```

If `fetch` redirects to a login page, the tab isn't a figma.com tab yet — `browser_navigate` to
`https://www.figma.com/files` first, then retry. (You don't need the specific design open for cookie
reads; you DO open the file to drive the editor or read specs.)

## Router — pick the recipe for the goal

| The user wants… | Recipe | Reference |
|---|---|---|
| find files / "where is X" | `figmaApi.recents()` / `figmaApi.search(q)` | `references/cookie-endpoints.md` |
| **context from a brand book / design system** | published tokens (`searchDesignSystem`) + open key frames → render + `browser_observe` specs → §Context | `references/dev-mode-read.md` |
| **replicate a frame/group/layer in code** | select by node-id → one render + per-node specs + tokens → §Replicate | `references/design-to-code.md` |
| exact specs/tokens of a node | cheap-first: published tokens → `browser_observe` panel text → one small render → §Specs | `references/dev-mode-read.md` |
| **export a layer as SVG/PNG** | §Export (Copy-as-SVG, or the export panel) | — |
| the design system / tokens / components | `figmaApi.searchDesignSystem(libraryKey)` — **library key ≠ file key**, published only | `references/cookie-endpoints.md` |
| comments / version history | `figmaApi.comments(key)` / `figmaApi.versions(key)` | `references/cookie-endpoints.md` |
| post a comment (write) | confirm first | `references/writes.md` |
| a complete node-by-node JSON tree / local vars / draw new nodes | not reachable (WS/Plugin) — deliver render+specs+tokens and say so | — |

## Drive the editor — Figma's own command bus

You can run the **same actions Figma's menus and shortcuts run**, from `pageEval`, via
`window.App.triggerAction(name)`. This is the stable, supported way to operate the editor — use it
instead of poking React internals.

```js
// open the file (selecting a node by URL is the robust way to "select" — no canvas clicking)
// browser_navigate to:  https://www.figma.com/design/<KEY>/x?node-id=<NODE-ID-WITH-DASH>
await globalThis.pageEval(`window.App.triggerAction('select-all')`);   // verified action; flips selection on
return await globalThis.pageEval(`window._fullscreen_._hasSelection()`); // -> true
```

⚠️ `triggerAction` only handles names that exist in its internal switch; an **unknown name no-ops
silently** (no error, no effect). So don't *assume* an action exists from a shortcut/menu label — e.g.
there is **no** `copy-as-svg` action; that export goes through the right-click menu (see §Export).
`select-all`, zoom-to-selection, and the other built-in menu commands are real; verify an effect (like
`_hasSelection()`) rather than trusting the call returned.

To **select** a specific node, navigate to its `?node-id=` URL (dash form, e.g. `2-2747`) — that
selects and frames it. To page through several nodes, change the URL `node-id` one at a time. Do
**not** click canvas coordinates to select (the canvas is one opaque `<canvas>`), and do **not** walk
React fibers or call `window.SceneGraph`/`CanvasSelection` (those globals are minified *class
constructors*, not live instances — they throw and break every release).

## Context — brand book / design system (a top use case)

Goal: pull enough from a brand/design-system file to use it as context in code.

1. **Published tokens first** — `figmaApi.searchDesignSystem(libraryKey)` gives *named* tokens
   (`color/brand/primary`, `space/4`) and components directly, no image, no DOM. Cheapest and most
   reusable. (Needs a **published library** key; the file key from the URL only works if that file is
   itself published as a library — otherwise it has no published system, say so.)
2. **Open the key frames and read them** — for each frame that matters, navigate to its node-id URL,
   take **one** `thumbnailUrl` render, and read the panel specs with `browser_observe`. A brand book
   is usually a handful of frames (colors, type, spacing, components) — cover those, don't try to
   dump every layer.
3. **Summarize as reusable context** — token names + the few specs + one render per surface. That's
   what code needs; the full tree is neither reachable nor necessary here.

## Replicate a frame/group/layer in code

1. **Resolve + select.** `const { key, nodeId } = figmaApi.parseUrl(URL)`; `browser_navigate` to the
   `?node-id=` URL so the node is selected and framed.
2. **One render (authoritative).** `figmaApi.thumbnailUrl(key, nodeId)` → `browser_navigate` →
   **one** `tab.screenshot()`. That single downscaled image is your visual target.
3. **Specs, cheap-first.** Published tokens (so you use real names) + `browser_observe` panel text
   (Width/Height, fills, type, padding/gap/radius). See §Specs.
4. **(Optional) SVG of the exact vectors** — §Export, when an icon/logo/illustration needs the real
   path data rather than a reconstruction.
5. **Write code** to the user's conventions: their components + token system first, Figma's published
   token names as the bridge, inspect numbers only for one-offs. Cite frame name + key.

## Specs — cheap-first, never hack internals

Resolve "what are the exact colors/fonts/sizes/spacing" from the cheapest source and stop when you
have it:

1. **Published tokens** — `figmaApi.searchDesignSystem(libraryKey)` (named, no image/DOM).
2. **Panel text via `browser_observe`** — open the node, read the inspect/properties panel as a
   semantic text tree. Cheap (text, not pixels). Details + a defensive DOM fallback:
   `references/dev-mode-read.md`.
3. **One small render** — only if you still need to *see* it: a single `thumbnailUrl`
   navigate+screenshot. Never a full-res Dev Mode viewport screenshot.

## Export a layer as SVG / PNG

**Preferred: the `figma_copy_svg` tool.** On a figma.com tab the harness announces a dedicated
`figma_copy_svg` tool — use it instead of hand-driving the menu. Call it with `{ nodeUrl: "<figma URL
with ?node-id=…>", savePath: "<absolute path>" }` (omit `nodeUrl` to export the current selection).
It drives Figma's own Main menu → Edit → Copy as → Copy as SVG, reads the SVG off the clipboard,
writes it to the file, and returns `{ savedPath, byteLength, shapeCount, looksEmpty, singleRectOnly,
nodeName }`. **Check `looksEmpty` before reporting success**. Treat `singleRectOnly` as a soft warning
that the export may just be a background rectangle, but do not call it empty without other context. If
the tool isn't present, you're not on a figma.com tab. The manual fallback below is only for when the
tool is unavailable.

**Manual fallback — Copy as SVG (does NOT modify the file).** First, the dead end: there is **no** `copy-as-svg` action
on the command bus (not a case in `triggerAction`'s switch — it silently no-ops; a real run wasted ~12
min on this). The route is the **right-click "Copy as SVG" context-menu item**, driven as CDP mouse
events via `tab.cdp` (`Input.dispatchMouseEvent`) — `tab.cua`/radiuswright clicks time out on the
background agent tab. **Do this in-harness via `tab.cdp`** — never shell out to a node process / the
debug port (non-portable, banned; see "Don't improvise").

> ⚠️ **Known reliability gap (verify, don't assume).** In-harness `tab.cdp` *opens* the context menu
> reliably, but a `tab.cdp` click on the **"Copy as SVG" item** has been observed to NOT actually fire
> Figma's copy (the clipboard keeps its prior contents). So **always** plant a clipboard sentinel
> first and confirm it was replaced by real `<svg>` content. If after **two** attempts the sentinel
> survives (copy didn't fire), do **not** escalate to an external CDP/debug-port process — switch to
> the **export-panel** route below, or tell the user copy-as-SVG isn't landing in this build and offer
> the export-panel (mutating) alternative. Getting this click to reliably trigger the copy is a known
> harness limitation, not something to brute-force around.

```js
// Helper: dispatch a real click at (x,y) via the in-harness CDP bridge.
const cdp = (m, p) => tab.cdp.send(m, p);
const clickAt = async (x, y, button = 'left') => {
  const buttons = button === 'right' ? 2 : 1;
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved',    x, y, button: 'none', buttons: 0 });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed',  x, y, button, buttons, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
};
// rect-center of an element by data-testid (robust selectors, NOT React fibers)
const centerOf = (sel) => pageEval(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});
  if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
```

1. **Select the node** — navigate to its `?node-id=` URL (dash form). Confirm
   `pageEval('window._fullscreen_._hasSelection()')` → `true` before copying.
2. **Right-click the node's layers-panel row** to open the context menu. Its row is
   `[data-testid="<NODE-ID-COLON>-layers-panel-row"]` (e.g. `2:2747-layers-panel-row`):
   `const r = await centerOf('[data-testid="2:2747-layers-panel-row"]'); await clickAt(r.x, r.y, 'right');`
3. **Click "Copy as SVG."** The item is `[data-testid="dropdown-option-Copy as SVG"]` (some builds nest
   it under a **"Copy/Paste as"** submenu — click that first to reveal it):
   `const s = await centerOf('[data-testid="dropdown-option-Copy as SVG"]'); await clickAt(s.x, s.y);`
4. **Read the clipboard** (verified working from a claimed tab):
   ```js
   const clip = await tab.clipboard.read();
   const svg = clip.text || clip.html || ''; // the SVG lands in .text or .html
   return { len: svg.length, head: svg.slice(0, 120) };
   ```
   (Or `await pageEval('navigator.clipboard.readText()')`.) To plant a sentinel before the copy, use
   `await tab.clipboard.write([{ entries: [{ mimeType: 'text/plain', text: 'sentinel' }] }])`.

**Fallback:** if `tab.cdp` input or the menu selectors don't pan out after **two** honest attempts,
switch to the export-panel route below. Do **not** reach for an external process / the debug port.

**Always verify the export before reporting it.** A node can be a bare background rect, so a *valid*
`<svg>` can still contain no design. After copying, check the SVG actually has content — more than one
shape (a `<path>`/`<image>`/multiple elements), a byte length consistent with the render, and a
viewBox matching the node's render. If it's a lone `<rect fill="white"/>`, say so and report what the
node actually is — do **not** call an empty export "exact".

**Export panel → file download (fallback — MUTATES the file).** Only after Copy as SVG fails twice.
Select the node; in `[data-testid="fullscreen-export-panel"]` click **Add export settings**, switch
the format to **SVG**, click **Export …** — Radius auto-saves to `~/Downloads` (no save dialog). Read it
from disk, then **verify content** as above. ⚠️ "Add export settings" writes a *synced* export-setting
onto the node — a real edit; remove it afterward (or only do this with the user's ok). The whole-file
thumbnail render (`thumbnailUrl`) is raster, not vector — use it for vision, not for SVG output.

## Image budget — the #1 way this skill overflows

- **One render, downscaled.** A single `tab.screenshot()` per node and reason from it. Do **not** read
  multiple full-res images, and do **not** slice a frame into N crops/JPEGs — that is exactly what
  blew the context window in a real run.
- **Never read raw image bytes into context.** Don't `fetch()` an image and hand back base64 / a data
  URL. Navigate + screenshot only (the harness downscales screenshots; raw bytes are not downscaled).
- More detail on one region → zoom and take **one** fresh screenshot; replace, don't accumulate.

## Don't improvise — these paths don't work here and spiral

If a render or read fails, take **one** `tab.screenshot()` and report the gap. Get what the render +
per-node specs + published tokens give, state where coverage is partial, and **stop** — don't escalate
into archaeology. All of the following fail here and balloon the context window (a real export run
burned ~12 min cycling through them):

- **No external runtimes**: never shell out to Python / puppeteer / an external Chrome / headless
  browsers.
- **No bundle/asset spelunking**: never download or grep Figma's webpack bundles, JS chunks, or assets
  to disk looking for action names or endpoints.
- **No internals faking**: never walk React fibers or minified scene-graph constructors
  (`window.SceneGraph`/`CanvasSelection`) to reconstruct a node tree.
- **No REST/endpoint guessing**: do not try the public `api.figma.com/v1/*` API (you have no PAT — it
  403s "Invalid token") or brute-force internal `/api/image[s]`, `/export?format=svg`, etc. The node
  tree and vector export are **not** cookie/REST-reachable; only the routes in
  `references/cookie-endpoints.md` work. SVG comes from §Export (the clipboard), nowhere else.
- **No credential/secret hunting**: do not read browser cookie databases off disk or hunt for
  `FIGMA*` tokens in env files — reading cookie/secret stores is off-limits and gets you nothing the
  authed `fetch` doesn't.
- **No external/out-of-band CDP**: don't shell out to a `node`/python process that connects to the
  app's `127.0.0.1:<remote-debug>` port (or `/json/list`) to drive the page. That port is a dev-only
  artifact — it isn't open in a real user's Radius, so the path isn't portable, and it bypasses the
  harness control lease. CDP itself is fine **in-harness**: use `tab.cdp.send(...)` (Runtime.evaluate,
  Input.dispatchMouseEvent, etc.) — that's exactly what `pageEval` and the §Export click helper do.

If the sanctioned path (render + specs + tokens + clipboard SVG) can't deliver, that's the honest
boundary — report it; do not work around it.

**Don't `browser_observe` the whole Figma editor.** A full observe of the editor page returns
**hundreds of KB to >1 MB** (every layer row, toolbar button, panel control) and overflows fast. Read
the **specific** panel/region you need as text (scoped `tab.observe`/DOM read of the inspect or layers
panel), not the entire page; one such observe, not a loop.

## Writes — confirm first, every time

Posting a comment hits the user's real account: **state exactly what you'll do and get explicit
go-ahead first.** Figma's internal API uses session + WAF auth (no plain CSRF cookie), so capture a
real request's headers via `tab.network` before replaying a POST — see `references/writes.md`.
Editing the *design* (drawing/moving nodes) is not supported by this skill.

## Gotchas

- Real routes are singular **file**: `/api/file_metadata/{key}`, `/api/versions/{key}`,
  `/api/file/{key}/comments`. `/api/files/{key}/…` and `/metadata` **404**. Don't guess routes —
  `figmaApi.raw(path)` a known one or observe the real request.
- `searchDesignSystem` wants a **published library key**, not the file key from the URL. A file only
  has a library key once published as a library; if the call 403s/empties, it has no published system
  — say so and read tokens via `browser_observe` instead of retrying with the file key.
- `node-id` is **dash** form in URLs/thumbnails (`1-23`) and **colon** form in API ids (`1:23`);
  `parseUrl` normalizes to colon, `thumbnailUrl` re-dashes.
- The recents/file list is virtualized DOM — call `figmaApi.recents()`, don't scrape it.
- `&m=dev` forces Dev Mode (toggles the inspect panel), but you usually don't need it — the Design-mode
  properties panel via `browser_observe` carries the same numbers, and Dev Mode can require a paid seat.
