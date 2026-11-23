import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

import {
  buildPageFingerprintScript,
  buildPageReadScript,
  parsePageFingerprintResult,
  parsePageReadResult,
  type PageReadParams,
} from '../../../src/shared/content-fetch/page-reader-script.ts'

const PARAMS: PageReadParams = {
  selectors: [],
  landmarkSelectors: ['[role=main]', '[role=article]', 'main', 'article'],
  linkStyle: 'text',
  maxChars: 200_000,
  waitForDomMs: 50,
}

const FILLER = 'Enough words to count as real page content. '.repeat(4)

function page(body: string, url = 'https://example.test/docs/page'): JSDOM {
  return new JSDOM(
    `<!doctype html><html><head><title>Page title</title><style>p{}</style></head><body>${body}</body></html>`,
    { url, runScripts: 'outside-only' },
  )
}

async function read(dom: JSDOM, params: Partial<PageReadParams> = {}) {
  const result = parsePageReadResult(await dom.window.eval(buildPageReadScript({ ...PARAMS, ...params })))
  assert.ok(result, 'the reader returns a well-formed result')
  return result
}

async function fingerprint(dom: JSDOM, params: Partial<PageReadParams> = {}) {
  const { waitForDomMs: _wait, ...shape } = { ...PARAMS, ...params }
  const result = parsePageFingerprintResult(await dom.window.eval(buildPageFingerprintScript(shape)))
  assert.ok(result, 'the probe returns a well-formed result')
  return result
}

test('page reader turns the main content into markdown and leaves the rest of the page out', async () => {
  const dom = page(`
    <nav><a href="/home">Site navigation</a></nav>
    <main>
      <h1>Hello <em>world</em></h1>
      <p>${FILLER}A <a href="/guide?x=1" title="Guide">relative link</a> and <code>inline code</code>.</p>
      <ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul>
      <ol><li>First</li><li>Second</li></ol>
      <blockquote><p>Quoted</p></blockquote>
      <table><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody><tr><td>a|b</td><td>2</td></tr></tbody></table>
      <script>window.secret = 'script text'</script>
      <div hidden>hidden text</div>
      <img src="data:image/png;base64,AAAA" alt="inline image"> <img src="/pic.png" alt="picture">
    </main>
    <footer>Footer text</footer>`)

  const result = await read(dom)

  assert.equal(result.url, 'https://example.test/docs/page')
  assert.equal(result.title, 'Page title')
  assert.equal(result.matchedSelector, 'main')
  assert.equal(result.truncated, false)
  assert.match(result.markdown, /^# Hello \*world\*$/m)
  assert.ok(result.markdown.includes('A relative link and `inline code`.'), 'a link is its words, without its address')
  assert.ok(!result.markdown.includes('/guide'))
  assert.match(result.markdown, /`inline code`/)
  assert.match(result.markdown, /^- One\n- Two\n\n {2}- Nested$/m)
  assert.match(result.markdown, /^1\. First\n2\. Second$/m)
  assert.match(result.markdown, /^> Quoted$/m)
  assert.match(result.markdown, /^\| Key \| Value \|\n\| --- \| --- \|\n\| a\\\|b \| 2 \|$/m)
  assert.ok(result.markdown.endsWith('inline image picture'), 'an image is its description, not its address')
  for (const absent of ['Site navigation', 'Footer text', 'script text', 'hidden text', 'base64', 'pic.png']) {
    assert.ok(!result.markdown.includes(absent), `"${absent}" is not part of the content`)
  }
})

test('page reader keeps a sentence whole across comments and dropped elements', async () => {
  const dom = page(`<main><p>${FILLER}</p><p>As of 2026<style>.note{}</style><!-- citation --><span hidden>[update]</span>, the most <abbr title="widely">used</abbr> browser.</p><div>Loose text <script>track()</script>continues here.</div></main>`)

  const { markdown } = await read(dom)

  assert.ok(markdown.includes('As of 2026, the most used browser.'))
  assert.ok(markdown.includes('Loose text continues here.'))
})

test('page reader keeps line breaks inside code blocks', async () => {
  const dom = page(`<main><p>${FILLER}</p><pre><code class="language-ts">const a = 1
  if (a) {
    run()
  }</code></pre></main>`)

  const { markdown } = await read(dom)

  assert.ok(markdown.includes('```ts\nconst a = 1\n  if (a) {\n    run()\n  }\n```'))
})

test('page reader reads the whole body when the content container is nearly empty', async () => {
  const dom = page(`<main><span>Menu</span></main><div><h2>Story</h2><p>${FILLER}</p></div>`)

  const result = await read(dom)

  assert.equal(result.matchedSelector, undefined)
  assert.match(result.markdown, /^## Story$/m)
  assert.ok(result.markdown.includes('Enough words'))
})

test('page reader keeps a small container when the page has nothing more to offer', async () => {
  const dom = page('<main><p>42 degrees</p></main>')

  const result = await read(dom)

  assert.equal(result.matchedSelector, 'main')
  assert.equal(result.markdown, '42 degrees')
})

test('page reader leaves out menus, site headers and footers, and sidebars', async () => {
  const dom = page(`
    <header><a href="/">Site name</a></header>
    <nav><a href="/a">Menu item</a></nav>
    <div role="navigation">Breadcrumb trail</div>
    <div>
      <article>
        <header><h1>Article title</h1><p>By the author</p></header>
        <p>${FILLER}</p>
        <footer>Filed under: news</footer>
      </article>
      <aside>Related stories</aside>
      <div role="complementary">Newsletter signup</div>
    </div>
    <footer>Copyright notice</footer>`)

  const { markdown } = await read(dom, { landmarkSelectors: [] })

  for (const kept of ['# Article title', 'By the author', 'Enough words', 'Filed under: news']) {
    assert.ok(markdown.includes(kept), `"${kept}" is part of the content`)
  }
  for (const dropped of ['Site name', 'Menu item', 'Breadcrumb trail', 'Related stories', 'Newsletter signup', 'Copyright notice']) {
    assert.ok(!markdown.includes(dropped), `"${dropped}" is page chrome`)
  }
})

test('page reader leaves out elements the page does not render', async () => {
  const dom = page(`<main><p>${FILLER}</p><div id="menu"><p>Collapsed menu entry</p></div><span id="inline">Inline text</span></main>`)
  const asked: string[] = []
  // jsdom has no layout; stand in for the browser's answer.
  dom.window.Element.prototype.checkVisibility = function (this: Element): boolean {
    asked.push(this.id || this.localName)
    return this.id !== 'menu'
  }

  const { markdown } = await read(dom)

  assert.ok(!markdown.includes('Collapsed menu entry'))
  assert.ok(markdown.includes('Inline text'))
  assert.ok(!asked.includes('inline'), 'inline elements are not asked one by one')
})

test('page reader reads through a wrapper that has no box of its own', async () => {
  const dom = page(`<main><p>${FILLER}</p><div id="wrapper"><p>Inside the wrapper</p></div><div id="gone"><p>Not on the page</p></div></main>`)
  // jsdom has no layout; stand in for the browser's answers.
  dom.window.Element.prototype.checkVisibility = function (this: Element): boolean {
    return this.id !== 'wrapper' && this.id !== 'gone'
  }
  dom.window.document.getElementById('wrapper')?.setAttribute('style', 'display: contents')
  dom.window.document.getElementById('gone')?.setAttribute('style', 'display: none')

  const { markdown } = await read(dom)

  assert.ok(markdown.includes('Inside the wrapper'), 'a display: contents wrapper still shows its children')
  assert.ok(!markdown.includes('Not on the page'))
})

test('page reader skips a landmark that is one small part of the page', async () => {
  const teaser = `<article><h3>Teaser</h3><p>${FILLER}</p></article>`
  const dom = page(`<div class="feed">${teaser.repeat(8)}</div>`)

  const result = await read(dom)

  assert.equal(result.matchedSelector, undefined)
  assert.equal(result.markdown.match(/### Teaser/g)?.length, 8)
})

test('page reader reads a small container when a site rule asks for it', async () => {
  const dom = page(`<div data-card="answer"><p>${FILLER}</p></div><div><p>${FILLER.repeat(20)}</p></div>`)

  const result = await read(dom, { selectors: ['[data-card=answer]'] })

  assert.equal(result.matchedSelector, '[data-card=answer]')
  assert.ok(result.markdown.length < FILLER.length * 2)
})

test('page reader accepts the XPath selector forms the scraping rules use', async () => {
  const dom = page(`<div role="main"><p>${FILLER}</p></div><aside>Aside</aside>`)

  const result = await read(dom, { selectors: ["//*[@role='main']"] })

  assert.equal(result.matchedSelector, "//*[@role='main']")
  assert.ok(!result.markdown.includes('Aside'))
})

test('page reader follows shadow roots and slots as the page renders them', async () => {
  const dom = page(`<main><p>${FILLER}</p><div id="host"><span>Slotted text</span></div></main>`)
  const host = dom.window.document.getElementById('host')
  assert.ok(host)
  host.attachShadow({ mode: 'open' }).innerHTML = '<h3>Shadow heading</h3><slot></slot>'

  const { markdown } = await read(dom)

  assert.match(markdown, /^### Shadow heading$/m)
  assert.ok(markdown.includes('Slotted text'))
})

test('page reader stops at the character budget and says so', async () => {
  const paragraphs = Array.from({ length: 200 }, (_, index) => `<p>Paragraph ${index} ${FILLER}</p>`).join('')
  const dom = page(`<main>${paragraphs}</main>`)

  const result = await read(dom, { maxChars: 2_000 })

  assert.equal(result.truncated, true)
  assert.ok(result.markdown.length <= 2_000)
  assert.ok(result.markdown.startsWith('Paragraph 0'))
})

test('page reader can keep link addresses in place when asked', async () => {
  const dom = page(`<main><p>${FILLER}A <a href="/guide?x=1" title="Guide">relative link</a>.</p></main>`)

  const { markdown } = await read(dom, { linkStyle: 'inline' })

  assert.ok(markdown.includes('[relative link](https://example.test/guide?x=1 "Guide")'))
})

test('the character budget stops the walk inside one large list or table', async () => {
  const items = Array.from({ length: 4_000 }, (_, index) => `<li>Item ${index} ${FILLER}</li>`).join('')
  const rows = Array.from({ length: 4_000 }, (_, index) => `<tr><td>Row ${index}</td><td>${FILLER}</td></tr>`).join('')
  for (const body of [`<ul>${items}</ul>`, `<table><tbody>${rows}</tbody></table>`]) {
    const dom = page(`<main>${body}</main>`)
    let visited = 0
    dom.window.Element.prototype.checkVisibility = function (): boolean {
      visited += 1
      return true
    }

    const result = await read(dom, { maxChars: 2_000 })

    assert.equal(result.truncated, true)
    assert.ok(result.markdown.length <= 2_000)
    assert.ok(visited < 200, `walked ${visited} elements for a 2,000 character budget`)
  }
})

test('the character budget cuts a single oversized block of text', async () => {
  const dom = page(`<main><pre>${'log line\n'.repeat(50_000)}</pre><p>After the log</p></main>`)

  const result = await read(dom, { maxChars: 2_000 })

  assert.equal(result.truncated, true)
  assert.ok(result.markdown.length <= 2_000)
  assert.ok(result.markdown.startsWith('```\nlog line'))
  assert.ok(!result.markdown.includes('After the log'))
})

test('page reader can collect links as references', async () => {
  const dom = page(`<main><p>${FILLER}<a href="https://a.test/">A</a> and <a href="https://a.test/">again</a>.</p></main>`)

  const { markdown } = await read(dom, { linkStyle: 'reference' })

  assert.ok(markdown.includes('[A][1] and [again][1].'))
  assert.match(markdown, /^\[1\]: https:\/\/a\.test\/$/m)
})

test('page reader drops link targets that are not addresses', async () => {
  const dom = page(`<main><p>${FILLER}<a href="javascript:void(0)">Open menu</a></p></main>`)

  const { markdown } = await read(dom)

  assert.ok(markdown.includes('Open menu'))
  assert.ok(!markdown.includes('javascript:'))
})

test('fingerprint matches the read of an unchanged page and changes with its text', async () => {
  const dom = page(`<main><p id="p">${FILLER}</p></main>`)

  const result = await read(dom)
  const probe = await fingerprint(dom)
  assert.equal(probe.fingerprint, result.fingerprint)
  assert.equal(probe.url, 'https://example.test/docs/page')
  assert.ok(!('markdown' in probe), 'a probe carries no content')

  const paragraph = dom.window.document.getElementById('p')
  assert.ok(paragraph)
  paragraph.textContent = paragraph.textContent?.replace('Enough', 'Plenty') ?? ''
  assert.notEqual((await fingerprint(dom)).fingerprint, result.fingerprint)
})

test('fingerprint changes with anything a read would return differently', async () => {
  const dom = page(`<main><p>${FILLER}</p><div id="more" hidden><p>Expanded section</p></div><div id="host"></div><a id="link" href="/one">A link</a></main>`)
  const document = dom.window.document
  const host = document.getElementById('host')
  assert.ok(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = '<p>Shadow text</p>'
  const before = (await read(dom)).fingerprint

  // A section the page reveals: the body's text is the same as before.
  document.getElementById('more')?.removeAttribute('hidden')
  const revealed = (await fingerprint(dom)).fingerprint
  assert.notEqual(revealed, before)
  assert.equal((await read(dom)).fingerprint, revealed)

  // Text inside a shadow root is not part of the body's text at all.
  shadow.innerHTML = '<p>Shadow text, updated</p>'
  const shadowChanged = (await fingerprint(dom)).fingerprint
  assert.notEqual(shadowChanged, revealed)

  // The title is part of what is sent.
  document.title = 'Another title'
  assert.notEqual((await fingerprint(dom)).fingerprint, shadowChanged)
})

test('fingerprint is only comparable for the same kind of read', async () => {
  const dom = page(`<main><p>${FILLER}<a href="/guide">A link</a></p></main>`)

  const asText = (await read(dom)).fingerprint
  assert.equal((await fingerprint(dom)).fingerprint, asText)
  assert.notEqual((await fingerprint(dom, { linkStyle: 'inline' })).fingerprint, asText)
  assert.equal((await fingerprint(dom, { linkStyle: 'inline' })).fingerprint, (await read(dom, { linkStyle: 'inline' })).fingerprint)
})

test('result parsers reject values that are not reader results', () => {
  assert.equal(parsePageReadResult('<html></html>'), null)
  assert.equal(parsePageReadResult({ version: 2, url: 'u', markdown: '', fingerprint: 'f', readyState: 'complete' }), null)
  assert.equal(parsePageFingerprintResult(null), null)
  assert.equal(parsePageFingerprintResult({ version: 1, url: 'u' }), null)
})
