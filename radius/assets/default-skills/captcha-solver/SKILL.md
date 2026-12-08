---
name: captcha-solver
description: Read this skill when a page has a CAPTCHA that needs solving, including captcha, recaptcha, turnstile, hcaptcha, i'm not a robot, verify you are human, challenge, Cloudflare, or image CAPTCHA.
---

# Captcha Solver

## Keywords

- captcha
- recaptcha
- turnstile
- hcaptcha
- i'm not a robot
- verify you are human
- challenge

## Solving CAPTCHAs

Use the `captcha` global in REPL. Five methods: `click`, `locate`, `drag`, `hold`, `readText`. `click` and `drag` return the page after the action so you can verify it; `hold` returns whether the challenge cleared.

## Checkbox CAPTCHAs

```js
// Click the checkbox. With no bounds, captcha.click finds the widget itself
// (Turnstile, reCAPTCHA, hCaptcha), including inside a closed shadow root,
// where document.querySelector('iframe') and the accessibility tree see nothing.
const tree = await captcha.click();
// tree = post-click snapshot -- check if widget shows checkmark / "verified"
```

If `captcha.click()` reports no widget frame but a challenge is on screen, take a screenshot (`return await tab.screenshot()`), read the checkbox position from it, and pass `captcha.click({ x, y, width, height })` in viewport CSS pixels.

## Slider / Puzzle Drag CAPTCHAs

```js
// Drag from the slider handle to the target position
const tree = await captcha.drag(page, { x: 150, y: 300 }, { x: 450, y: 300 });
// tree = post-drag snapshot -- check if puzzle solved

// With more granular steps for precision
const tree = await captcha.drag(page, from, to, { steps: 40 });
```

## Press-and-hold CAPTCHAs ("Press & Hold", "Quick verification")

The button is drawn inside a full-page iframe, so the accessibility tree is empty and locators cannot reach it. Find it on a screenshot and hold it by viewport coordinates:

```js
// 1. Look. The screenshot is in device pixels: divide by deviceScaleFactor for CSS pixels.
return await tab.screenshot();
```

```js
// 2. Hold the button (bounds or its centre point, viewport CSS pixels).
//    Run this cell with timeoutMs: 30000 - the hold itself takes about 15 s.
return await captcha.hold(page, { x: 206, y: 488, width: 232, height: 56 });
// -> { heldMs: 15200, cleared: true }
```

`captcha.hold` moves onto the button, presses, keeps it down for 15 s by default (`{ ms: 20000 }` for a slower bar, 20 s maximum; it stops sooner if the challenge leaves the page), then releases. The challenge usually clears just after the release. Do not build this from `mouse.down` / `sleep` / `mouse.up`: a short or motionless hold fails the challenge.

- `cleared: true` - the challenge is gone. The page behind it is printed under the result as "Page after this cell"; carry on from there.
- `cleared: false` - take one more screenshot. If the button moved or the bar restarted, hold once more at the new position with `{ ms: 20000 }`. After two failed holds, stop and report the block; repeated attempts make the site less likely to let the session through.

## Text / Number CAPTCHAs

```js
// OCR the CAPTCHA image region
const text = await captcha.readText(page, { x: 100, y: 200, width: 200, height: 60 });
// -> "xK7m2"

// Or OCR the full page (if bounds unknown)
const text = await captcha.readText(page);

// Then fill the input
await page.locator('input').fill(text);
```

## Image Grid CAPTCHAs (reCAPTCHA "select all images…")

Clicking the checkbox often expands into an image grid ("select all images with bicycles"). The grid lives inside a **cross-origin challenge iframe**, so you cannot query the tiles with `document.querySelector` — you must work in viewport coordinates. Don't compute cell coordinates by hand; paste this `captchaGrid` helper into a `browser_run`. It locates the challenge iframe, maps every cell to a click point, finds the Verify button, and returns the challenge screenshot **inline** so you can see the tiles.

```js
// Locate the reCAPTCHA challenge iframe and map its grid to click coordinates.
// You only classify tiles from the returned screenshot — no pixel math.
async function captchaGrid({ size = 3 } = {}) {
  const frame = await tab.playwright.evaluate(() => {
    const frames = [...document.querySelectorAll('iframe')];
    const f = frames.find(el => /bframe|recaptcha.*(challenge|bframe)/i.test((el.src || '') + ' ' + (el.title || '')))
      || frames.map(el => [el, el.getBoundingClientRect()])
               .sort((a, b) => b[1].width * b[1].height - a[1].width * a[1].height)
               .map(([el]) => el)[0];
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  if (!frame) throw new Error('No reCAPTCHA challenge iframe found — is the grid open?');

  // reCAPTCHA bframe layout (ratios of the iframe, robust to scaling):
  // top ~21% instruction banner, a near-full-width square image grid, ~12% footer (Verify).
  const bannerH = frame.height * 0.21;
  const footerH = frame.height * 0.12;
  const gridX = frame.x + frame.width * 0.03;
  const gridW = frame.width * 0.94;
  const gridY = frame.y + bannerH;
  const gridH = frame.height - bannerH - footerH;
  const cells = {};
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      cells[`r${r + 1}c${c + 1}`] = {
        x: Math.round(gridX + (c + 0.5) * gridW / size),
        y: Math.round(gridY + (r + 0.5) * gridH / size),
      };
    }
  }
  const verify = { x: Math.round(frame.x + frame.width - 58), y: Math.round(frame.y + frame.height - 30) };
  const round = Math.round.bind(Math);
  const shot = await tab.screenshot({
    crop: { x: round(frame.x), y: round(frame.y), width: round(frame.width), height: round(frame.height) },
  });
  return { frame, size, cells, verify, image: shot.image }; // screenshot renders inline
}
```

Then solve it in two `browser_run` calls — one to look, one to act:

```js
// 1. Open/refresh the grid view (returns the screenshot inline, with a cell→point map)
return await captchaGrid({ size: 3 });   // use size: 4 for 4×4 "one big image" challenges
```

```js
// 2. From the screenshot, decide which positions match, then click + verify.
const g = await captchaGrid({ size: 3 });
for (const label of ['r1c2', 'r2c3', 'r3c1']) {  // <-- the matching tiles you saw
  await tab.cua.click(g.cells[label]);
  await sleep(200);
}
await tab.cua.click(g.verify);
await sleep(2500);
return await captchaGrid({ size: 3 });  // re-screenshot to confirm solved / see the next challenge
```

Notes:
- reCAPTCHA **rotates challenges** (bicycles → crosswalks → …) and **replaces selected tiles** with new images after each click. Re-screenshot and re-evaluate before each Verify; expect 2–4 rounds.
- The cell map uses reCAPTCHA's default proportions — glance at the screenshot to confirm the points land on tile centers; nudge a coordinate if a frame is unusually sized.
- **Know when to stop.** A Google **"/sorry/" "unusual traffic"** interstitial is an IP/session reputation block, *not* a solvable puzzle — solving a grid won't grant durable access and the next navigation re-triggers it. After ~1–2 failed rounds on such a page, stop and report the block rather than grinding.

## Methods

- `captcha.click(page?, bounds?): Promise<string>`
  Click within bounds (left-center), wait 3s, return snapshot tree. Without bounds it locates the checkbox widget first.
- `captcha.locate(page?): Promise<{ kind, bounds } | null>`
  The checkbox widget frame and its viewport bounds, or null when the page has none.
- `captcha.drag(page?, from, to, opts?): Promise<string>`
  Drag between two viewport coordinates. `opts.steps` controls smoothness (default 20). Returns snapshot tree.
- `captcha.hold(page?, target, opts?): Promise<{ heldMs, cleared }>`
  Press and hold at `target` (bounds, held at their centre, or a `{ x, y }` point). `opts.ms` is the longest hold (default 15000, max 20000); it ends early when the challenge leaves the page.
- `captcha.readText(page?, bounds?): Promise<string | null>`
  Screenshot (optionally clipped to bounds), OCR via vision model, return the text.

## Tips

- CAPTCHA widgets are often inside iframes; viewport coordinates via `tab.cua.click({ x, y })` reach them.
- A `browser_run` that returns a screenshot (e.g. `return await tab.screenshot({ crop: bounds })`) now renders the image inline — use it to inspect CAPTCHA state instead of a separate `browser_observe`.
- For image grid challenges use the `captchaGrid` helper above rather than hand-computing cell coordinates.
