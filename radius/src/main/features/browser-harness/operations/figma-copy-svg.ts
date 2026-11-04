import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { electronClipboard } from '@main/lib/electron-clipboard'

import { browserSessions } from '../session/index.ts'

import { parseFigmaCopySvgInput } from './browser-harness-inputs.ts'
import { announceSyntheticKeyInput } from '../page-session/synthetic-input-announcer.ts'

// Figma's "Copy as SVG" is reached through the editor's own menu bar
// (Main menu → Edit → Copy as → Copy as SVG); there is no `triggerAction`
// command for it. We drive that path with raw CDP mouse events against the
// tab's WebContents and then read the SVG off the system clipboard. This is the
// in-process port of the sequence that was proven to actually fire the copy.

const SVG_INLINE_MAX_CHARS = 12_000
const SHAPE_TAGS = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'image', 'use', 'text']
// One pass counts the same as one regex per tag: no tag is a prefix of
// another followed by [\s>], and a match holds no '<' after its first char,
// so matches never overlap. Used only with .match, which resets lastIndex.
const SHAPE_TAG_PATTERN = new RegExp(`<(?:${SHAPE_TAGS.join('|')})[\\s>]`, 'gi')

type RuntimeEvaluateResult = {
  result?: { value?: unknown }
  exceptionDetails?: { text?: string; exception?: { description?: string } }
}

type MenuHit = {
  x: number
  y: number
  left: number
  top: number
  w: number
  h: number
  text?: string
  ariaDisabled?: string | null
}

function isFigmaDesignUrl(url: string): boolean {
  return /^https?:\/\/([a-z0-9-]+\.)?figma\.com\//i.test(url)
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export async function figmaCopySvg(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { nodeUrl, savePath } = parseFigmaCopySvgInput(input)
  // Resolve the durable session's active page (opens/owns one if needed) rather
  // than the raw target — keeps fullscreen chat fullscreen and handles disallowed
  // initial targets the same way the rest of the harness does.
  const { page } = await browserSessions.for(context).ensureActivePageWithInfo(context, {
    allowCreate: false,
    allowCreateOnLostTarget: true,
  })
  const wc = page.wc

  // Defense in depth: the tool is only announced to the model on a figma.com
  // tab, but never drive this menu choreography against a non-Figma page.
  const liveUrl = (() => {
    try {
      return wc.getURL()
    } catch {
      return ''
    }
  })()
  if (!isFigmaDesignUrl(nodeUrl || liveUrl)) {
    throw new Error('figma_copy_svg only runs on a figma.com tab (or with a figma.com nodeUrl).')
  }

  const evalMain = async (expression: string): Promise<unknown> => {
    const raw = (await page.cdp.sendJson('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      // Grant transient user activation for the evaluation. The menu items open on
      // untrusted DOM events, but Figma's "Copy as SVG" writes to the clipboard,
      // which the browser blocks without user activation — userGesture supplies it.
      userGesture: true,
    })) as RuntimeEvaluateResult
    if (raw?.exceptionDetails) {
      throw new Error(
        raw.exceptionDetails.exception?.description || raw.exceptionDetails.text || 'figma_copy_svg page evaluation failed',
      )
    }
    return raw?.result?.value
  }

  const pollFor = async <T>(fn: () => Promise<T | null>, attempts: number, delayMs: number): Promise<T | null> => {
    for (let i = 0; i < attempts; i += 1) {
      const value = await fn()
      if (value) return value
      await sleep(delayMs)
    }
    return null
  }
  const pressEscape = async (): Promise<void> => {
    announceSyntheticKeyInput(page.wc)
    await page.cdp.sendJson('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }).catch(() => undefined)
    await page.cdp.sendJson('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }).catch(() => undefined)
    announceSyntheticKeyInput(page.wc, { phase: 'end' })
  }

  const centerSelector = async (selector: string): Promise<MenuHit | null> =>
    (await evalMain(
      `(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return null; const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,left:r.left,top:r.top,w:r.width,h:r.height};})()`,
    )) as MenuHit | null

  const menuTexts = async (): Promise<unknown> =>
    evalMain(
      `(()=>[...document.querySelectorAll('[role="menuitem"]')].map(el=>(el.innerText||el.textContent||'').trim().split('\\n')[0]).filter(Boolean).slice(0,60))()`,
    )

  const hasSelection = async (): Promise<boolean> =>
    Boolean(
      await evalMain(
        `Boolean(window._fullscreen_&&window._fullscreen_._hasSelection&&window._fullscreen_._hasSelection())`,
      ).catch(() => false),
    )

  // Select the node. Use CDP Page.navigate (not wc.loadURL/page.goto — Figma's
  // service worker makes wc.loadURL reject). Navigate to the node URL and confirm
  // by checking the editor both has a selection AND the live URL's node-id matches
  // what we asked for, retrying until it does — Figma's router can drop the
  // requested node-id and land on the file default (node-id=0-1). Crucially, do
  // this BEFORE any focus/lifecycle emulation: emulating focus on the tab before
  // navigating makes Figma restore its last view instead of honoring the deep-link.
  // Without a node URL, use the live selection.
  const requestedNodeId = nodeUrl ? (nodeUrl.match(/[?&]node-id=([^&]+)/)?.[1] ?? null) : null
  // Returns the active selection's node-id (from the URL) when a node is selected,
  // else null.
  const selectedNodeId = async (): Promise<string | null> =>
    ((await evalMain(`(()=>{
      const sel = Boolean(window._fullscreen_&&window._fullscreen_._hasSelection&&window._fullscreen_._hasSelection());
      if (!sel) return null;
      try { return new URLSearchParams(location.search).get('node-id') || ''; } catch (e) { return ''; }
    })()`).catch(() => null)) as string | null)

  // Clear any focus emulation left over from a prior export on this tab (ours, or
  // the AgentPage's): with focus emulation enabled, Figma restores its last view
  // instead of honoring the deep-link node-id, which makes the 2nd+ export on a tab
  // fail. Navigation must happen with emulation OFF.
  await page.cdp.sendJson('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => undefined)

  let selectionConfirmed = false
  if (nodeUrl) {
    const sep = nodeUrl.includes('?') ? '&' : '?'
    for (let attempt = 0; attempt < 4 && !selectionConfirmed; attempt += 1) {
      const freshUrl = `${nodeUrl}${sep}solsvgexport=${Date.now()}_${attempt}`
      await page.cdp.sendJson('Page.navigate', { url: freshUrl }).catch(() => undefined)
      await sleep(3_000)
      await pressEscape()
      const norm = (s: string | null): string => (s ?? '').replace(/:/g, '-')
      const want = norm(requestedNodeId)
      const matched = await pollFor(async () => {
        const cur = await selectedNodeId()
        // Accept once a node is selected and the URL carries the requested node-id
        // (tolerating dash/colon formatting). Fall back to any selection if the URL
        // node-id can't be read.
        if (cur === null) return null
        return norm(cur) === want || cur === '' ? true : null
      }, 16, 500)
      selectionConfirmed = Boolean(matched)
    }
  } else {
    await pressEscape()
    selectionConfirmed = Boolean(await pollFor(async () => ((await hasSelection()) ? true : null), 14, 600))
  }
  if (!selectionConfirmed) {
    // Report where Figma actually landed so a wrong node-id is easy to spot.
    const landedNodeId = (await evalMain(
      `(()=>{ try { return new URLSearchParams(location.search).get('node-id'); } catch (e) { return null; } })()`,
    ).catch(() => null)) as string | null
    throw new Error(
      nodeUrl
        ? `Figma did not select node ${requestedNodeId} after navigation (it landed on node-id ${landedNodeId ?? 'unknown'}). Double-check the node-id is valid in this file.`
        : 'No Figma node is selected. Pass a nodeUrl with ?node-id=… or select a layer first.',
    )
  }

  // Now that the node is selected, emulate focus + active lifecycle so the menu's
  // portal overlay is composited and the in-page DOM event dispatch (below) lands.
  // This is done AFTER navigation on purpose — doing it before makes Figma restore
  // its last view instead of honoring the deep-link node-id. We do NOT foreground
  // the tab in the UI; the menu is driven via DOM dispatch, so the user's visible
  // tab is left untouched.
  await page.cdp.sendJson('Page.bringToFront').catch(() => undefined)
  await page.cdp.sendJson('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined)
  await page.cdp.sendJson('Page.setWebLifecycleState', { state: 'active' }).catch(() => undefined)
  try {
    wc.focus()
  } catch {
    // best effort
  }

  // Best-effort selected-node name. Do not fall back to the page <h1>: in Figma
  // that is usually the file name, which is misleading when returned as nodeName.
  const nodeName = ((await evalMain(`(()=>{
    const el = document.querySelector('[data-testid="node-name-editor"]')
      || document.querySelector('[data-testid="layer-name"]')
      || document.querySelector('[class*="layerName"], [class*="layer_name"]');
    if (el) return (el.textContent||'').trim().slice(0,120) || null;
    return null;
  })()`).catch(() => null)) as string | null) ?? null

  // Drive the menu by dispatching full pointer/mouse event sequences directly on
  // the elements in the page (Runtime.evaluate, main world) rather than synthetic
  // coordinate input. Background WebContentsViews don't hit-test the menu's portal
  // overlay, so coordinate clicks are dropped — but dispatching the events on the
  // element bypasses hit-testing entirely, and Figma's handlers fire on them.
  const FIRE = `
    function __fire(el, types){
      const r=el.getBoundingClientRect(); const cx=r.left+r.width/2, cy=r.top+r.height/2;
      try { el.scrollIntoView({block:'nearest'}); } catch(e){}
      try { if (el.focus) el.focus(); } catch(e){}
      for(const t of types){
        const up = t.endsWith('up')||t.indexOf('over')>=0||t.indexOf('enter')>=0||t.indexOf('move')>=0;
        const common={bubbles:true,cancelable:true,composed:true,clientX:cx,clientY:cy,screenX:cx,screenY:cy,view:window,button:0,buttons:up?0:1,detail:1};
        let ev;
        if(t.indexOf('pointer')===0) ev=new PointerEvent(t,{...common,pointerId:1,pointerType:'mouse',isPrimary:true,width:1,height:1,pressure:up?0:0.5});
        else ev=new MouseEvent(t,common);
        el.dispatchEvent(ev);
      }
    }
    const __clickSeq=['pointerover','pointerenter','mouseover','mouseenter','pointermove','mousemove','pointerdown','mousedown','pointerup','mouseup','click'];
    const __hoverSeq=['pointerover','pointerenter','mouseover','mouseenter','pointermove','mousemove'];
  `

  const fireSelector = async (selector: string): Promise<boolean> =>
    Boolean(await evalMain(`(()=>{ ${FIRE}
      const el=document.querySelector(${JSON.stringify(selector)});
      if(!el) return false; __fire(el,__clickSeq); return true;
    })()`).catch(() => false))

  type FireResult = { ok: boolean; disabled?: boolean; items?: string[] }
  const fireMenuItem = async (
    label: string,
    mode: 'click' | 'hover',
    opts: { minX?: number; maxX?: number; preferRight?: boolean } = {},
  ): Promise<FireResult> =>
    ((await evalMain(`(()=>{ ${FIRE}
      const label=${JSON.stringify(label)};
      const minX=${opts.minX ?? -9999}, maxX=${opts.maxX ?? 99999}, preferRight=${opts.preferRight ? 'true' : 'false'};
      const cands=[...document.querySelectorAll('[role="menuitem"]')].filter(el=>{
        const text=(el.innerText||el.textContent||'').trim();
        if(text.split('\\n')[0]!==label && text!==label) return false;
        const r=el.getBoundingClientRect(); const s=getComputedStyle(el);
        return r.width>0&&r.height>0&&r.left>=minX&&r.left<=maxX&&s.display!=='none'&&s.visibility!=='hidden';
      });
      cands.sort((a,b)=>{const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect(); return (preferRight? rb.left-ra.left : ra.left-rb.left)|| ra.top-rb.top;});
      const el=cands[0];
      if(!el) return {ok:false, items:[...document.querySelectorAll('[role="menuitem"]')].map(e=>(e.innerText||'').trim().split('\\n')[0]).filter(Boolean).slice(0,40)};
      const disabled=el.getAttribute('aria-disabled')==='true';
      if(!disabled) __fire(el, ${mode === 'hover' ? '__hoverSeq' : '__clickSeq'});
      return {ok:true, disabled};
    })()`).catch(() => ({ ok: false }))) as FireResult)

  // Confirm the Main menu button exists, then walk: Main menu → Edit → Copy as → Copy as SVG.
  const mainPresent = await pollFor(
    async () => ((await centerSelector('button[aria-label="Main menu"]')) ? true : null),
    16,
    500,
  )
  if (!mainPresent) throw new Error('Figma Main menu button not found (editor may not be loaded).')

  const walkStep = async (
    open: () => Promise<unknown>,
    label: string,
    mode: 'click' | 'hover',
    opts: { minX?: number; maxX?: number; preferRight?: boolean },
  ): Promise<FireResult> => {
    let res: FireResult = { ok: false }
    for (let attempt = 0; attempt < 4 && !res.ok; attempt += 1) {
      await open()
      await sleep(350)
      res = await pollFor(async () => {
        const r = await fireMenuItem(label, mode, opts)
        return r.ok ? r : null
      }, 6, 200) ?? { ok: false }
    }
    if (!res.ok) throw new Error(`Figma ${label} not found. Visible menu items: ${JSON.stringify(res.items ?? (await menuTexts()))}`)
    return res
  }

  // Figma's Main menu is a vertical dropdown (File / Edit / View / …); cascading
  // submenus open to the right. Match items by label and prefer the rightmost
  // (deepest submenu); hover to keep parents open, click leaves to invoke.
  await walkStep(() => fireSelector('button[aria-label="Main menu"]'), 'Edit', 'click', { preferRight: true })
  await walkStep(() => fireMenuItem('Edit', 'hover', { preferRight: true }), 'Copy as', 'hover', { preferRight: true })

  // Plant a sentinel in BOTH clipboard channels BEFORE the click that copies. The
  // copy is asynchronous and Figma may write the SVG to either the text or the
  // html channel, so writing only one channel could leave a stale SVG in the
  // other (a false positive), and writing after the click could clobber a copy
  // that already landed (a false negative). Sentinel-first, single click, then poll.
  const sentinel = `__figma_copy_svg_sentinel_${Date.now()}__`
  await electronClipboard.write([
    {
      entries: [
        { mimeType: 'text/plain', text: sentinel },
        { mimeType: 'text/html', text: sentinel },
      ],
    },
  ])

  const copySvg = await walkStep(() => fireMenuItem('Copy as', 'hover', { preferRight: true }), 'Copy as SVG', 'click', { preferRight: true })
  if (copySvg.disabled) throw new Error('Figma "Copy as SVG" is disabled for the current selection.')

  // Poll the system clipboard for the SVG (it replaces the sentinel asynchronously).
  let svg = ''
  for (let attempt = 0; attempt < 25; attempt += 1) {
    await sleep(200)
    const items = await electronClipboard.read()
    const entries = items.flatMap((item) => item.entries)
    const text = entries.find((entry) => entry.mimeType === 'text/plain')?.text ?? ''
    const html = entries.find((entry) => entry.mimeType === 'text/html')?.text ?? ''
    const source = text.includes('<svg') ? text : html.includes('<svg') ? html : ''
    if (source) {
      const match = source.match(/<svg[\s\S]*?<\/svg>/i)
      if (match) {
        svg = match[0]
        break
      }
    }
  }
  if (!svg) {
    throw new Error('Copy as SVG did not land on the clipboard (sentinel survived). The menu click may not have fired.')
  }

  const shapeCount = svg.match(SHAPE_TAG_PATTERN)?.length ?? 0
  // Empty means no shape-bearing elements. A lone rect may just be a background
  // layer, but it can also be a legitimate one-shape export, so expose it as
  // separate metadata instead of folding it into looksEmpty.
  const singleRectOnly = shapeCount === 1 && /<rect[\s>]/i.test(svg) &&
    !/<(path|image|use|text|circle|ellipse|polygon|polyline|line)[\s>]/i.test(svg)
  const looksEmpty = shapeCount === 0

  // Persist the SVG to a file (avoids dumping a large string into model context).
  const targetPath = savePath && isAbsolute(savePath)
    ? savePath
    : join(tmpdir(), `figma-svg-${Date.now()}.svg`)
  let savedPath: string | null = null
  let saveError: string | null = null
  try {
    await writeFile(targetPath, svg, 'utf8')
    savedPath = targetPath
  } catch (error) {
    saveError = error instanceof Error ? error.message : String(error)
  }

  // Leave the tab clean: focus emulation off, so a subsequent export (or normal
  // use) navigates with emulation disabled and Figma honors deep-link node-ids.
  await page.cdp.sendJson('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => undefined)

  return {
    ok: true,
    savedPath,
    ...(saveError ? { saveError } : {}),
    byteLength: Buffer.byteLength(svg, 'utf8'),
    shapeCount,
    looksEmpty,
    singleRectOnly,
    nodeName,
    selectionConfirmed,
    svgHead: svg.slice(0, 200),
    ...(svg.length <= SVG_INLINE_MAX_CHARS ? { svg } : { svgTruncated: true }),
  }
}
