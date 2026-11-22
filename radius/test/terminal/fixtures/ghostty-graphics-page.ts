import { Terminal, instantiateGhostty } from '../../../../packages/ghostty-terminal/src/index'

declare const __GHOSTTY_WASM__: string

Object.assign(window, { runGraphicsChecks: async () => {
  const { ghostty, evidence } = await instantiateGhostty(Uint8Array.from(atob(__GHOSTTY_WASM__), c => c.charCodeAt(0)))
  const host = document.querySelector<HTMLElement>('#terminal')!
  const t = new Terminal({ ghostty, cols: 56, rows: 16, cursorBlink: false, fontSize: 14,
    theme: { background: '#18202b', foreground: '#e4ebf5' } })
  t.open(host)
  const canvas = host.querySelector('canvas')!, ctx = canvas.getContext('2d')!
  // Test-only inspection of the production renderer, not a replacement renderer.
  const renderer = (t as unknown as { renderer: { getMetrics(): { width: number; height: number } } }).renderer
  const metrics = renderer.getMetrics(), scale = devicePixelRatio
  const assert = (value: unknown, label: string) => { if (!value) throw Error(label) }
  const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const write = async (data: string) => { t.write(data); await paint() }
  const command = (control: string, payload = '') => `\x1b_G${control};${payload}\x1b\\`
  const pixel = (col: number, row: number) => Array.from(ctx.getImageData(
    Math.floor(col * metrics.width * scale), Math.floor(row * metrics.height * scale), 1, 1).data)
  const isRed = (p: number[]) => p[0] > 240 && p[1] < 10 && p[2] < 10
  const responses: string[] = [], input: string[] = [], cases: string[] = []
  t.onResponse(data => responses.push(data)); t.onData(data => input.push(data))
  const source = document.createElement('canvas')
  source.width = 80; source.height = 40
  const sourceCtx = source.getContext('2d')!
  sourceCtx.fillStyle = '#ff0000'; sourceCtx.fillRect(0, 0, 40, 40)
  sourceCtx.fillStyle = '#0066ff'; sourceCtx.fillRect(40, 0, 40, 40)
  const png = source.toDataURL('image/png').split(',')[1]
  try {
    await write(command('a=q,i=31,f=24,s=1,v=1', 'AAAA'))
    assert(responses.join('').includes('i=31;OK'), 'graphics support query response')
    assert(input.length === 0, 'protocol replies must not become user input')
    cases.push('query response channel')
    const draw = () => write('\x1b[2;3H' + command('a=T,i=42,p=1,f=100,c=8,r=4,C=1', png))
    await draw()
    assert(isRed(pixel(3, 2)), 'PNG must paint red at its placement')
    assert(pixel(8, 2)[2] > 240, 'PNG must paint blue in the second half')
    cases.push('PNG decoding and scaled Canvas placement')
    // Dirty text redraws must not erase an image or repeatedly blend its alpha.
    await write('\x1b[2;3Hhello')
    assert(isRed(pixel(3, 2)), 'positive-z image survives text redraw')
    cases.push('text invalidation preserves image')
    await write(command('a=d,d=I,i=42'))
    assert(!isRed(pixel(3, 2)), 'deletion clears old image pixels')
    await write('\x1b[2J\x1b[H')
    await draw()
    await write('\x1b[?1049h')
    assert(!isRed(pixel(3, 2)), 'alternate screen must not show main-screen images')
    await write('\x1b[?1049l')
    assert(isRed(pixel(3, 2)), 'main-screen image restored after alternate screen')
    cases.push('deletion and alternate screens')
    await write('\x1b[16;1H\r\n'.repeat(12))
    assert(!isRed(pixel(3, 2)), 'image scrolls out with its text anchor')
    t.scrollToTop(); await paint()
    assert(isRed(pixel(3, 2)), 'scrollback restores image at original text anchor')
    t.scrollToBottom(); await paint()
    cases.push('scrollback image anchoring')
    t.reset(); await paint()
    assert(!isRed(pixel(3, 2)), 'reset removes images and renderer cache')
    cases.push('reset releases graphics')
    await write('\x1b[?25l\x1b[2;3H' + command('a=T,i=42,p=1,f=32,s=1,v=1,c=4,r=3,C=1,z=-1073741825', '/wAA/w=='))
    assert(isRed(pixel(3, 2)), 'below-background image remains visible behind default cells')
    await write('\x1b[3;4H\x1b[48;2;0;0;0m \x1b[0m')
    assert(pixel(3.5, 2.5).slice(0, 3).every(v => v === 0), `explicit black cell covers below-background image: ${pixel(3.5, 2.5)}`)
    cases.push('negative-z layers and explicit black backgrounds')
    await write(command('a=d,d=I,i=42'))
    await write('\x1b[2J\x1b[H\x1b[?25l')
    await draw()
    t.resize(64, 20); await paint()
    assert(isRed(pixel(3, 2)), 'resize preserves image placement')
    cases.push('resize')
    await write('\x1b[?5h')
    assert(pixel(30, 14).slice(0, 3).join(',') === '228,235,245', 'reverse-color mode must update the screen background')
    assert(isRed(pixel(3, 2)), 'changing the background must not hide the image')
    await write('\x1b[?5l')
    cases.push('dynamic terminal colors')
    await write('\x1b[1;1HKitty graphics protocol\x1b[8;3HInline PNG / RGB / RGBA / zlib\x1b[10;3HNative Ghostty parsing and placement\x1b[12;3HCanvas composition / scrolling / deletion')
    return { evidence, cases, scale, image: canvas.toDataURL() }
  } finally { t.dispose() }
} })
