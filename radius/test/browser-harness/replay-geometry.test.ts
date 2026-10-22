import assert from 'node:assert/strict'
import test from 'node:test'
import { pageFrame, pointInRecording, rectInRecording, recordingMappingAt, recordingContentAt, reviewEffect, type RecordingGeometry } from '../../../tools/agent-harness/braintrust-custom-views/replay-geometry.ts'

test('Qatar baggage read maps into the scaled page, not the blank lower recording area', () => {
  const viewport = { width: 1024, height: 640 }, recording = { width: 616, height: 778 }
  // Actual searchPage receipt from braintrust-capture-fix-1001-r3.
  const rect = rectInRecording({ x: 148, y: 513, width: 122, height: 40 }, viewport, recording)!
  assert.equal(rect.x * recording.width, 89.03125)
  assert.equal(rect.y * recording.height, 308.6015625)
  assert.equal(rect.height * recording.height, 24.0625)
  assert.ok((rect.y + rect.height) * recording.height < 385)
  assert.deepEqual(pointInRecording({ x: 148, y: 513 }, viewport, recording), { x: rect.x, y: rect.y })
})

test('short panes and normal panes keep one scale; offscreen geometry is clipped or omitted', () => {
  const viewport = { width: 1024, height: 640 }
  assert.deepEqual(pageFrame(viewport, { width: 616, height: 300 }), { scale: 0.46875, width: 480, height: 300 })
  assert.deepEqual(rectInRecording({ x: -20, y: 620, width: 100, height: 100 }, viewport, { width: 1024, height: 640 }), { x: 0, y: 620 / 640, width: 80 / 1024, height: 20 / 640 })
  assert.equal(rectInRecording({ x: 100, y: 650, width: 20, height: 20 }, viewport, { width: 616, height: 778 }), null)
  assert.equal(pointInRecording({ x: 100, y: 650 }, viewport, { width: 616, height: 778 }), null)
  assert.equal(pointInRecording({ x: NaN, y: 10 }, viewport, { width: 616, height: 778 }), null)
  assert.equal(pageFrame(viewport, { width: 0, height: 778 }), null)
})

test('historical screen labels describe page viewport checks without rewriting saved evidence', () => {
  assert.equal(reviewEffect('1 on screen, 2 off screen; text not on screen'), '1 in page viewport, 2 outside page viewport; text outside page viewport')
})

test('new recordings map cursor and reads through the saved crop and padding at playback time', () => {
  const viewport = { width: 1024, height: 640 }, recording = { width: 512, height: 320 }
  const geometry: RecordingGeometry = { version: 1, ...recording, segments: [
    { at: 10, viewport: null, content: { x: 0, y: 0, width: 405, height: 320 } },
    { at: 11, viewport, content: { x: 0, y: 0, ...recording } },
    { at: 12, viewport: { width: 640, height: 640 }, content: { x: 0, y: 0, width: 320, height: 320 } },
  ] }
  assert.equal(recordingMappingAt(undefined, 11), undefined, 'legacy mapping remains available')
  assert.equal(pointInRecording({ x: 512, y: 320 }, viewport, recording, recordingMappingAt(geometry, 10.5)), null)
  const mapping = recordingMappingAt(geometry, 11.5)
  assert.deepEqual(pointInRecording({ x: 512, y: 320 }, viewport, recording, mapping), { x: .5, y: .5 })
  assert.deepEqual(rectInRecording({ x: 200, y: 100, width: 100, height: 100 }, viewport, recording, mapping),
    { x: 100 / 512, y: 50 / 320, width: 50 / 512, height: 50 / 320 })
  const resized = recordingMappingAt(geometry, 12)
  assert.equal(pointInRecording({ x: 512, y: 320 }, viewport, recording, resized), null, 'old event coordinates do not migrate to a different viewport')
  assert.deepEqual(pointInRecording({ x: 320, y: 320 }, { width: 640, height: 640 }, recording, resized), { x: 160 / 512, y: .5 })
  assert.equal(pointInRecording({ x: 10, y: 10 }, viewport, { width: 1048, height: 828 }, mapping), null, 'metadata for another movie is not used')
})


test('GOV.UK narrow frames remove encoded padding while unverified overlays stay hidden', () => {
  const recording = { width: 512, height: 320 };
  const narrow = { x: 0, y: 0, width: 210, height: 320 };
  const geometry: RecordingGeometry = { version: 1, ...recording, segments: [
    { at: 100, viewport: { width: 1024, height: 640 }, content: { x: 0, y: 0, ...recording } },
    { at: 110, viewport: null, content: narrow },
  ] };
  assert.deepEqual(recordingContentAt(geometry, 115, recording), narrow);
  assert.equal(recordingMappingAt(geometry, 115), null, 'display crop does not enable unverified cursor or boxes');
  assert.deepEqual(recordingContentAt(geometry, 105, recording), { x: 0, y: 0, ...recording });
  assert.equal(recordingContentAt(geometry, 99, recording), null);
  assert.equal(recordingContentAt(undefined, 115, recording), null, 'never guess legacy crops');
  assert.equal(recordingContentAt(geometry, 115, { width: 1024, height: 640 }), null);
  for (const content of [{ ...narrow, x: -1 }, { ...narrow, width: 513 }, { ...narrow, height: 0 }, { ...narrow, x: NaN }]) {
    assert.equal(recordingContentAt({ ...geometry, segments: [{ at: 100, viewport: null, content }] }, 115, recording), null);
  }
});
