# Design-to-code workflow

The most common Figma ask: "here's a figma link, build it in code." This ties the cookie reads and
per-node reads into one flow. Use `globalThis.figmaApi` (install it once — see `../SKILL.md` →
Execution model; the body has no `document`/`location`, so pass the URL in as a string).

## The recipe

1. **Resolve the link.**
   ```js
   const { key, nodeId } = globalThis.figmaApi.parseUrl('PASTE_THE_URL');
   const meta = await globalThis.figmaApi.fileMetadata(key);
   return { key, nodeId, name: meta.name, canEdit: meta.can_edit, team: meta.team };
   ```

2. **See the design (authoritative).** Render the target node so you're coding against the real
   pixels, not a guess. Build the thumbnail URL, `browser_navigate` to it, take **one**
   `tab.screenshot()`. That single downscaled screenshot is your vision input.
   ```js
   const { key, nodeId } = globalThis.figmaApi.parseUrl('PASTE_THE_URL');
   return globalThis.figmaApi.thumbnailUrl(key, nodeId);   // webp URL → navigate, then screenshot ONCE
   ```
   If the link has no `node-id` (whole file), omit nodeId for the file thumbnail, or ask which frame.
   **Never** fetch the image bytes and read them as base64, and never slice the frame into multiple
   crops — one downscaled screenshot only (see the image-budget rules in `../SKILL.md`).

3. **Pull the design system so you use real token names.** If the file or its team has a published
   library, get the components + variables/tokens — then your code references *named* tokens
   (`color/brand/primary`, `space/4`) instead of hardcoded values.
   ```js
   // NOTE: searchDesignSystem wants a PUBLISHED LIBRARY key, not the file key from the URL.
   // The file key only works if this file is itself a published library. If you don't have a
   // library key (or this 403s / returns empty), the file just has no published design system —
   // skip it and read tokens from Dev Mode. Do NOT retry with the file key.
   const ds = await globalThis.figmaApi.searchDesignSystem(libraryKey);
   return { components: ds.components, tokens: ds.state_groups };
   ```

4. **Get exact specs where they matter** (spacing, radii, type ramp). Open the node and read the
   properties/inspect panel via `browser_observe` (no Dev Mode needed) — see `dev-mode-read.md`. Use
   these numbers to refine; verify each against the render from step 2.

5. **Write the code.** Match the user's codebase conventions first (their components, their token
   system); use Figma's published token names as the bridge; fall back to the inspect numbers only
   for one-off values. Cite the frame name + key so the mapping is traceable.

## What you can and can't promise

- ✅ Accurate **visual** target (render/screenshot) and **published** tokens/components — reliable.
- ✅ Per-node specs for the **frames you open in Dev Mode** — good, cross-checked against the image.
- ⚠️ **Exhaustive** per-layer specs across a whole file, or **local** (unpublished) variables —
  approximate at best over the browser; say so. A complete machine-readable scene graph isn't
  reachable from the cookie/Dev-Mode surface — work from the render plus the nodes you inspect.
- ❌ Pushing code **back into** Figma (code→design) — not supported here.

## Tips

- A shared "Dev Mode" link already carries the `node-id` — `parseUrl` extracts it; you usually don't
  need to hunt for the node.
- If the thumbnail URL 404s or won't render, the fallback is **exactly one** `tab.screenshot()` of
  the node open in the browser. Do **not** improvise — no Python, no puppeteer, no external Chrome, no
  downloading assets to disk. Render-in-tab → screenshot, or report you couldn't render it.
