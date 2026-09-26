import assert from 'node:assert/strict'
import test from 'node:test'

import type { AppearanceSnapshot } from '../../src/shared/appearance/contracts.ts'
import {
  RendererAppearanceApplicationService,
} from '../../src/renderer/shared/appearance/renderer-appearance-application-service.ts'

class MutableSource<T> {
  private readonly listeners = new Set<() => void>()

  constructor(private snapshot: T) {}

  readonly getSnapshot = (): T => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(snapshot: T): void {
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }
}

test('window appearance commits outside React and resolves private mode', () => {
  const appearance = new MutableSource<AppearanceSnapshot>({
    preference: 'light',
    resolvedTheme: 'light',
    revision: 1,
  })
  const profiles = new MutableSource({
    currentProfile: { offTheRecord: false },
  })
  const commits: Array<{ snapshot: AppearanceSnapshot; switching: boolean }> = []
  const service = new RendererAppearanceApplicationService(
    appearance,
    profiles,
    (snapshot, switching) => commits.push({ snapshot, switching }),
  )

  assert.equal(service.start(), true)
  assert.equal(service.start(), false)
  assert.deepEqual(commits, [{
    snapshot: {
      preference: 'light',
      resolvedTheme: 'light',
      revision: 1,
    },
    switching: false,
  }])

  profiles.publish({ currentProfile: { offTheRecord: true } })
  assert.deepEqual(commits.at(-1), {
    snapshot: {
      preference: 'light',
      resolvedTheme: 'dark',
      revision: 1,
    },
    switching: true,
  })

  appearance.publish({
    preference: 'system',
    resolvedTheme: 'light',
    revision: 2,
  })
  assert.deepEqual(commits.at(-1), {
    snapshot: {
      preference: 'system',
      resolvedTheme: 'dark',
      revision: 2,
    },
    switching: false,
  })

  const commitCount = commits.length
  assert.equal(service.dispose(), true)
  appearance.publish({
    preference: 'dark',
    resolvedTheme: 'dark',
    revision: 3,
  })
  assert.equal(commits.length, commitCount)
})
