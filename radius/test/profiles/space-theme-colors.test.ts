import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveProfileColor } from '../../src/shared/profiles/palette'
import { chatBubbleColor } from '../../src/shared/appearance/chat-bubble'
import { chatTextColor } from '../../src/shared/appearance/chat-text'
import { internalPageProfilePayload } from '../../src/renderer/features/profiles/renderer-internal-page-profile-service'
import { buildProfileFrameStyle } from '../../src/renderer/features/profiles/lib/profile-frame-style'

function luminance(hex: string) {
  const c = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  return c[0] * .2126 + c[1] * .7152 + c[2] * .0722
}

test('custom Space colors reach browser and internal chat without palette remapping', () => {
  const profile = { id: 'work', name: 'Work', avatar: '', partition: 'work', createdAtMs: 1,
    color: 'graphite' as const, spaceColorHex: '#54545C' }
  const color = resolveProfileColor(profile)
  assert.equal(color.hex, profile.spaceColorHex)
  assert.equal(color.isSpaceColor, true)
  assert.equal(internalPageProfilePayload(profile).colorHex, profile.spaceColorHex)
  const style = buildProfileFrameStyle(color.hex, color.isSpaceColor ? '' : color.id)
  assert.equal(style['--profile-loader-color' as keyof typeof style], profile.spaceColorHex)
  assert.equal(resolveProfileColor({ ...profile, spaceColorHex: 'invalid' }).isSpaceColor, undefined)
})

test('chat tint has readable text across the sRGB cube in light, dark and private appearance', () => {
  for (const dark of [false, true]) for (const privateWindow of [false, true]) {
    for (let r=0;r<=255;r+=17) for (let g=0;g<=255;g+=17) for (let b=0;b<=255;b+=17) {
      const accent = '#' + [r,g,b].map(n => n.toString(16).padStart(2,'0')).join('')
      const fill = luminance(chatBubbleColor(accent,dark,privateWindow))
      const ink = luminance(chatTextColor(dark,privateWindow))
      assert.ok((Math.max(fill,ink)+.05)/(Math.min(fill,ink)+.05) >= 4.5, accent)
    }
  }
  assert.notEqual(chatBubbleColor('#54545C',false),chatBubbleColor('#7DAFEF',false))
})
