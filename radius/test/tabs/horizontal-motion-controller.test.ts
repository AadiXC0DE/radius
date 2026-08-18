import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyHorizontalGroupSurfaceMotionCommands,
  applyHorizontalMotionCommands,
  type HorizontalActiveMotion,
} from '../../src/renderer/features/tabs/hooks/use-horizontal-motion-controller.ts'

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function fakeMotionElement(animationFactory: () => Animation) {
  const calls: unknown[] = []
  const style = {
    values: new Map<string, string>(),
    removeProperty(name: string) {
      this.values.delete(name)
    },
    setProperty(name: string, value: string) {
      this.values.set(name, value)
    },
  }
  const element = {
    animate(keyframes: unknown, options: unknown) {
      calls.push({ keyframes, options })
      return animationFactory()
    },
    style,
  }
  return { calls, element, style }
}

function fakeAnimation(finished: Promise<void> = new Promise<void>(() => {})) {
  return {
    cancelCalled: false,
    cancel() {
      this.cancelCalled = true
    },
    finished,
  }
}

function asAnimation(animation: ReturnType<typeof fakeAnimation>): Animation {
  return animation as unknown as Animation
}

test('horizontal motion adapter applies generated keyframes and tracks cancellation', () => {
  const animation = fakeAnimation()
  const { calls, element, style } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, HorizontalActiveMotion>()

  applyHorizontalMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 40, y: 0 },
      fromRenderKey: 'tab:1',
      fromSlotKind: 'tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'tab:1',
      slotKey: 'tab:1',
      slotKind: 'tab',
      to: { x: 0, y: 0 },
      toSlotKind: 'tab',
    },
  ], new Map([['tab:1', element as never]]), activeAnimations)

  assert.equal(calls.length, 1)
  assert.equal(style.values.get('will-change'), 'transform, opacity')
  assert.equal(activeAnimations.get('tab:1')?.animation, animation)
  assert.deepEqual(calls[0], {
    keyframes: [
      { opacity: 1, transform: 'translate3d(40px, 0px, 0)' },
      { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
    ],
    options: { duration: 200, easing: 'ease', fill: 'none' },
  })

  applyHorizontalMotionCommands([
    {
      fromSlotKind: 'tab',
      kind: 'hold',
      motionKey: 'tab:1',
      renderKey: 'tab:1',
      reason: 'layout-only',
      slotKey: 'tab:1',
      slotKind: 'tab',
      toSlotKind: 'tab',
    },
  ], new Map([['tab:1', element as never]]), activeAnimations)

  assert.equal(animation.cancelCalled, true)
  assert.equal(style.values.has('will-change'), false)
  assert.equal(activeAnimations.has('tab:1'), false)
})

test('horizontal group surface adapter applies anchored width keyframes without scaling radius', () => {
  const animation = fakeAnimation()
  const { calls, element, style } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, HorizontalActiveMotion>()

  applyHorizontalGroupSurfaceMotionCommands([
    {
      anchor: 'right',
      durationMs: 180,
      easing: 'ease-out',
      from: { width: 308, x: 0 },
      groupId: 'g',
      kind: 'group-surface-resize',
      surfaceKey: 'group:g',
      to: { width: 220, x: 0 },
    },
  ], new Map([['group:g', element as never]]), activeAnimations)

  assert.equal(style.values.get('left'), 'auto')
  assert.equal(style.values.get('right'), '0')
  assert.equal(style.values.get('transform-origin'), 'right center')
  assert.equal(style.values.get('width'), '220px')
  assert.equal(style.values.get('will-change'), 'transform, width')
  assert.deepEqual(calls[0], {
    keyframes: [
      {
        transform: 'translate3d(0px, 0, 0)',
        width: '308px',
      },
      {
        transform: 'translate3d(0px, 0, 0)',
        width: '220px',
      },
    ],
    options: { duration: 180, easing: 'ease-out', fill: 'none' },
  })
})

test('horizontal motion adapter ignores stale finished callbacks after handoff', async () => {
  const firstFinished = deferred()
  const firstAnimation = fakeAnimation(firstFinished.promise)
  const secondAnimation = fakeAnimation()
  const first = fakeMotionElement(() => asAnimation(firstAnimation))
  const second = fakeMotionElement(() => asAnimation(secondAnimation))
  const activeAnimations = new Map<string, HorizontalActiveMotion>()

  applyHorizontalMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 40, y: 0 },
      fromRenderKey: 'tab:1',
      fromSlotKind: 'tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'tab:1',
      slotKey: 'tab:1',
      slotKind: 'tab',
      to: { x: 0, y: 0 },
      toSlotKind: 'tab',
    },
  ], new Map([['tab:1', first.element as never]]), activeAnimations)

  applyHorizontalMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: -40, y: 0 },
      fromRenderKey: 'tab:1',
      fromSlotKind: 'tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'tab:1',
      slotKey: 'tab:1',
      slotKind: 'tab',
      to: { x: 0, y: 0 },
      toSlotKind: 'tab',
    },
  ], new Map([['tab:1', second.element as never]]), activeAnimations)

  firstFinished.resolve()
  await firstFinished.promise
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(activeAnimations.get('tab:1')?.animation, secondAnimation)
})
