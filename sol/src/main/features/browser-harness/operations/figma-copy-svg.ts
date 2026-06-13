import { clipboard } from 'electron'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { getBrowserPageSession } from '../page-session/index.ts'
import { resolveTargetWebContents } from '../targets/browser-harness-targets.ts'
import { browserHarnessTargetUrl } from '../targets/target-resolver.ts'

import { parseFigmaCopySvgInput } from './browser-harness-inputs.ts'

// Figma's "Copy as SVG" is reached through the editor's own menu bar
// (Main menu → Edit → Copy as → Copy as SVG); there is no `triggerAction`
// command for it. We drive that path with raw CDP mouse events against the
// tab's WebContents and then read the SVG off the system clipboard. This is the
// in-process port of the sequence that was proven to actually fire the copy.

const SVG_INLINE_MAX_CHARS = 12_000
const SHAPE_TAGS = ['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'image', 'use', 'text']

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
  context: SolAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { nodeUrl, savePath } = parseFigmaCopySvgInput(input)
  const wc = resolveTargetWebContents(context)

  // Defense in depth: the tool is only announced to the model on a figma.com
  // tab, but never drive this menu choreography against a non-Figma page.
  const contextUrl = browserHarnessTargetUrl(context)
  const liveUrl = (() => {
    try {
      return wc.getURL()
    } catch {
      return ''
    }
  })()
  if (!isFigmaDesignUrl(nodeUrl || liveUrl || contextUrl)) {
    throw new Error('figma_copy_svg only runs on a figma.com tab (or with a figma.com nodeUrl).')
  }

  const session = getBrowserPageSession(wc)
  await session.attach()

  const evalMain = async (expression: string): Promise<unknown> => {
    const raw = (await session.send('Runtime.evaluate', {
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
    await session.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }).catch(() => undefined)
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 }).catch(() => undefined)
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

  // Foreground the Figma tab. Synthetic input only actuates the editor menu when
  // the tab is the composited/active view — a background WebContentsView's portal
  // overlays are not hit-testable, so the click is silently dropped. We select the
  // tab in the UI, run the export, and restore the previous tab in `finally`.
  // Emulate focus + active lifecycle so a background/occluded tab does not get
  // throttled while we drive its editor. We do NOT foreground the tab in the UI:
  // the menu is driven via in-page DOM event dispatch (below), which bypasses
  // compositor hit-testing, so the user's visible tab is left untouched.
  await session.send('Page.bringToFront').catch(() => undefined)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined)
  await session.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => undefined)
  try {
    wc.focus()
  } catch {
    // best effort
  }
  await pressEscape()

  // Select the node. When a node URL is given, always navigate to it with a
  // unique cache-buster so Figma treats it as a fresh navigation and re-selects
  // the node — navigating to the URL already in the address bar (or relying on a
  // stale selection) does NOT reselect. Without a node URL, use the live
  // selection.
  if (nodeUrl) {
    const sep = nodeUrl.includes('?') ? '&' : '?'
    const freshUrl = `${nodeUrl}${sep}solsvgexport=${Date.now()}`
    await session.send('Page.navigate', { url: freshUrl }).catch(() => undefined)
    await sleep(3_000)
  }

  // Wait for the editor to be ready (selection active + Main menu rendered).
  // Figma can take several seconds to boot after a navigation.
  let selectionConfirmed = await pollFor(async () => ((await hasSelection()) ? true : null), 24, 750)
  if (!selectionConfirmed) selectionConfirmed = await hasSelection()
  if (!selectionConfirmed) {
    throw new Error(
      nodeUrl
        ? 'Figma did not report a selection after navigating to the node URL; double-check the node-id.'
        : 'No Figma node is selected. Pass a nodeUrl with ?node-id=… or select a layer first.',
    )
  }

  const nodeName = ((await evalMain(`(()=>{const h=document.querySelector('h1'); return h? (h.textContent||'').trim().slice(0,120): null;})()`).catch(() => null)) as string | null) ?? null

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
      __fire(el, ${mode === 'hover' ? '__hoverSeq' : '__clickSeq'});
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
  const copySvg = await walkStep(() => fireMenuItem('Copy as', 'hover', { preferRight: true }), 'Copy as SVG', 'click', { preferRight: true })
  if (copySvg.disabled) throw new Error('Figma "Copy as SVG" is disabled for the current selection.')

  // Plant a sentinel so we can confirm the copy actually replaced the clipboard
  // rather than reading stale contents.
  const sentinel = `__figma_copy_svg_sentinel_${Date.now()}__`
  clipboard.writeText(sentinel)
  // Re-fire the Copy as SVG item to trigger the copy.
  await fireMenuItem('Copy as SVG', 'click', { preferRight: true })

  // Poll the system clipboard for the SVG.
  let svg = ''
  for (let attempt = 0; attempt < 25; attempt += 1) {
    await sleep(200)
    const text = clipboard.readText()
    const html = clipboard.readHTML()
    const source = text.includes('<svg') ? text : html.includes('<svg') ? html : ''
    if (source && source !== sentinel) {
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

  const shapeCount = SHAPE_TAGS.reduce((total, tag) => total + (svg.match(new RegExp(`<${tag}[\\s>]`, 'gi'))?.length ?? 0), 0)
  const looksEmpty = shapeCount <= 1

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

  return {
    ok: true,
    savedPath,
    ...(saveError ? { saveError } : {}),
    byteLength: Buffer.byteLength(svg, 'utf8'),
    shapeCount,
    looksEmpty,
    nodeName,
    selectionConfirmed,
    svgHead: svg.slice(0, 200),
    ...(svg.length <= SVG_INLINE_MAX_CHARS ? { svg } : { svgTruncated: true }),
  }
}
