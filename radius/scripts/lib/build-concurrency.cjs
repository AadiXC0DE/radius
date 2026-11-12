// Keep independent builds overlapping without starting a compiler per addon/page.
function buildConcurrency(value, fallback = 2) {
  const count = Number(value ?? fallback)
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error(`Build concurrency must be a positive integer, got ${value}`)
  }
  return count
}

async function mapLimited(items, limit, run) {
  const results = new Array(items.length)
  let next = 0
  let failure
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failure) {
      const index = next++
      try {
        results[index] = await run(items[index], index)
      } catch (error) {
        failure = error
      }
    }
  }))
  // All started work has settled before callers can clean shared resources.
  if (failure) throw failure
  return results
}

module.exports = { buildConcurrency, mapLimited }
