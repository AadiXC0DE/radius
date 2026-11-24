import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererContentViewHostService,
} from '../../src/renderer/features/contentview/runtime/renderer-contentview-host-service.ts'

class FakeContentView extends EventTarget {
  readonly firstMouseModes: string[] = []
  throwOnFirstMouse: Error | null = null

  setFirstMouseBehavior(mode: string): void {
    if (this.throwOnFirstMouse) throw this.throwOnFirstMouse
    this.firstMouseModes.push(mode)
  }

  getBoundWebContentsId(): number | undefined {
    return undefined
  }
}

function element(value: FakeContentView): ContentViewElement {
  return value as unknown as ContentViewElement
}

const noPaneEvents = {
  observe: () => ({ disconnect: () => {} }),
  notify: () => {},
}

test('mounted browser contentviews forward the first click into an inactive pane', () => {
  const service = new RendererContentViewHostService(
    noPaneEvents as unknown as ConstructorParameters<typeof RendererContentViewHostService>[0],
  )
  const view = new FakeContentView()

  const release = service.mount('browser-cell:cell-1', {}, element(view))

  assert.deepEqual(view.firstMouseModes, ['focus-and-forward'])
  release()
})

test('a contentview that rejects first-mouse forwarding reports the error and still mounts', () => {
  const service = new RendererContentViewHostService(
    noPaneEvents as unknown as ConstructorParameters<typeof RendererContentViewHostService>[0],
  )
  const view = new FakeContentView()
  const failure = new Error('unsupported')
  view.throwOnFirstMouse = failure
  const errors: unknown[] = []

  const release = service.mount('browser-cell:cell-2', {}, element(view), {
    onBindError: (error) => errors.push(error),
  })

  assert.deepEqual(errors, [failure])
  assert.equal(typeof release, 'function')
  release()
})
