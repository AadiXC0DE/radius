# Per-node reads — deep design context without the WebSocket

> Reminder (see `../SKILL.md` → Execution model): a `browser_run` body has **no `document`/`window`/
> `location`**. Read the page through `globalThis.pageEval(expr)` (CDP main world) or `browser_observe`,
> and pass URLs in explicitly — never read `location.href` in the body. Dev Mode (`&m=dev`) is optional;
> the Design-mode properties panel carries the same numbers via `browser_observe`.

The cookie surface can't see the live node tree or a specific node's computed specs (those are
WS/client-side). To get per-node design context for code, **open the node in the editor and read what
it renders.** Two signals, in order of reliability:

1. **A clean render of the node** (authoritative — this is the actual design). Navigate to
   `figmaApi.thumbnailUrl(key, nodeId)` and take **one** `tab.screenshot()`; or screenshot the Dev
   Mode viewport directly. One downscaled image — never multiple, never sliced crops.
2. **The inspect panel's specs** (size, color, typography, spacing, generated CSS). Useful but
   client-rendered DOM — treat as *hints to verify against the render*, never as ground truth, and
   read it defensively.

Ground truth for "what does it look like" is always the image. The inspect numbers accelerate code
but can be stale or partial — cross-check.

## Step 1 — open the node

From a shared URL you already have `{ key, nodeId }` (via `figmaApi.parseUrl(URL)` — pass the URL in;
don't read `location`). Open it (add `&m=dev` only if you specifically want Dev Mode):

```
browser_navigate  https://www.figma.com/design/<KEY>/x?node-id=<NODE-ID-WITH-DASH>
```

Note `node-id` in the URL uses a dash (`1-23`), while the API id form uses a colon (`1:23`). Then wait
for the canvas + right panel to settle (read the URL back through `pageEval`, not `location`):

```js
await sleep(2500);
return await globalThis.pageEval(`JSON.stringify({ url: location.href, devMode: /[?&]m=dev/.test(location.href) })`);
```

If `m=dev` didn't stick (some files open in design mode), the node is still selected — the Design-mode
properties panel has the same numbers, so you usually don't need Dev Mode at all.

## Step 2 — get the authoritative render

Best: navigate to the cookie thumbnail (clean, no chrome) and screenshot it **once**. You already have
`{ key, nodeId }` from `figmaApi.parseUrl(URL)` in step 1:

```js
return globalThis.figmaApi.thumbnailUrl(key, nodeId);   // webp URL → browser_navigate here, then tab.screenshot() ONCE
```

If the thumbnail won't render, screenshot the Dev Mode viewport instead — `tab.screenshot()` returns
the image inline so you see the design directly:

```js
return await tab.screenshot();   // inline image of the current Dev Mode view
```

Either way: **one** screenshot. Do not fetch the image bytes as base64, do not slice into crops, and
do not shell out to Python/puppeteer/external Chrome — that path overflows the context window.

## Step 3 — read the inspect panel (defensively)

**Prefer `browser_observe` over `querySelector`.** `browser_observe` returns a semantic tree (roles +
text) of the page; the inspect panel's labels/values come through as text, and it doesn't break when
Figma reshuffles class names. Call `browser_observe`, then read the spec values out of the returned
tree (Width/Height, Fill/color hex, Font/size/weight/line-height, padding/gap, border-radius).

If you need to script extraction, **it must run in the page main world** — pass it to
`globalThis.pageEval` (the body has no `document`). **Anchor on visible text, not Figma class names**,
and guard every access (the #1 self-inflicted failure here is a `querySelector(...).x` TypeError on a
node that isn't there). The function below is text-anchored and never throws:

```js
// Runs INSIDE the page via pageEval; returns partial data, never throws. Stringify so it crosses CDP.
return await globalThis.pageEval(`(() => {
  const out = {};
  try {
    // Code panel (if in Dev Mode) renders a CSS block — the most stable source.
    const blocks = [...document.querySelectorAll('code, pre')]
      .map(el => (el.textContent || '').trim())
      .filter(t => /[:;]/.test(t) && /(width|height|color|background|font|padding|gap|border)/i.test(t));
    if (blocks.length) out.css = blocks;
    // Label/value pairs: element whose text is exactly a known label, read the nearest value.
    const wanted = ['Width','Height','Fill','Stroke','Font','Size','Weight','Line height','Padding','Gap','Radius','Opacity'];
    const props = {};
    for (const el of document.querySelectorAll('*')) {
      const t = (el.textContent || '').trim();
      if (t.length > 24) continue;
      const label = wanted.find(w => t.toLowerCase() === w.toLowerCase());
      if (!label || props[label]) continue;
      const sib = el.nextElementSibling || el.parentElement?.nextElementSibling;
      const val = (sib?.textContent || '').trim();
      if (val && val.length < 40) props[label] = val;
    }
    if (Object.keys(props).length) out.props = props;
  } catch (e) { out.error = String(e); }
  return JSON.stringify(out);
})()`);
```

Prefer `browser_observe` for this when you can — it's cheaper and class-name-proof. Use the scripted
read only when you need specific label/value pairs the semantic tree didn't surface.

This is intentionally lossy: it returns whatever it found (`css` blocks and/or `props`) and an error
string instead of throwing. If it comes back thin, fall back to `browser_observe` + the screenshot
and read the specs visually — that always works.

## Step 4 — combine into design context

For writing code, hand yourself: (a) the render/screenshot (what it looks like), (b) the published
tokens from `figmaApi.searchDesignSystem(libraryKey)` (so you use real token names, not hardcoded
hexes), and (c) the inspect `css`/`props` as numeric hints. See `design-to-code.md` for the full
workflow.

## Honest limits

- This reads **one selected node / view at a time** — there is no full-tree dump (that's WS).
- Inspect DOM is client-rendered and Figma changes it; the recipe degrades gracefully (you still have
  the image + tokens). Exact, complete, every-layer specs or fully reliable *local* variables aren't
  reachable from this browser surface — read what you can per node and flag where it's approximate.
- Don't click around the canvas to "select" nodes by coordinate to enumerate the tree — it's blind
  and brittle (the canvas is a single `<canvas>`). Drive selection via the URL `node-id` instead.
