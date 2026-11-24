import { parseSpaceLook, type SpaceLook } from '@shared/profiles/space-look'

/** Private windows keep their dark chrome regardless of app or Space overrides. */
export function spaceLookUsesDarkAppearance(look: SpaceLook | null | undefined, appDark: boolean, privateWindow: boolean): boolean {
  return privateWindow || (look?.appearance === 'dark' || (look?.appearance !== 'light' && appDark))
}

/** Presentation-only state; never changes tabs, IDs, sessions or stored colors. */
export class SpaceLookProjection {
  private seen = new Set<number>()
  private step = 0
  private initialized = false
  resolve(input: SpaceLook, tabIds: readonly number[], siteColor?: string | null): SpaceLook {
    const shifting = input.shiftWithTabs && input.colors.length > 1
    if (!shifting) this.step = 0
    if (this.initialized && shifting) for (const id of tabIds) if (!this.seen.has(id)) this.step++
    for (const id of tabIds) this.seen.add(id)
    this.initialized = true
    const look = parseSpaceLook(input)
    if (!look) return input
    if (look.shiftWithTabs && look.colors.length > 1) {
      const angle = this.step * 0.24
      look.colors = look.colors.map(color => {
        const x = color.x - 0.5, y = color.y - 0.5
        return { ...color, x: Math.max(0, Math.min(1, 0.5 + x*Math.cos(angle) - y*Math.sin(angle))),
          y: Math.max(0, Math.min(1, 0.5 + x*Math.sin(angle) + y*Math.cos(angle))) }
      })
    }
    if (look.takeSiteColor && siteColor && /^#[\da-f]{6}$/i.test(siteColor)) {
      look.colors[0] = { ...look.colors[0], hex: siteColor.toUpperCase() }
    }
    return look
  }
}
