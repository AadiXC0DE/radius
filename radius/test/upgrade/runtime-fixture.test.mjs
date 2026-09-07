/* global fetch, URLSearchParams */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createFixtureServer } from './runtime-fixture.mjs'

test('local runtime fixture preserves redirect and POST semantics without reflecting markup', async () => {
  const server = createFixtureServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const page = await fetch(origin)
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /Radius runtime checks/)
    assert.match(html, /radius_upgrade_test=persisted-149; Max-Age=3600;/)
    const redirect = await fetch(`${origin}/redirect`, { redirect: 'manual' })
    assert.equal(redirect.status, 302)
    assert.equal(redirect.headers.get('location'), '/next?redirected=1')
    const post = await fetch(`${origin}/post`, { method: 'POST', body: new URLSearchParams({ value: '<script>unsafe</script>' }) })
    assert.match(await post.text(), /&lt;script&gt;unsafe&lt;\/script&gt;/)
    assert.equal((await fetch(`${origin}/post`)).status, 404)
    assert.equal((await fetch(`${origin}/post`, { method: 'POST', body: 'x'.repeat(4097) })).status, 413)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
