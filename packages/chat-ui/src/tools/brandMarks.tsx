import * as React from 'react'
import { Bot } from 'lucide-react'
import { Claude, Cursor, OpenAI, Radius, ZLM } from '@inspector/brand-icons'

/**
 * Props every brand mark accepts — the subset shared by @inspector/brand-icons
 * components and lucide icons, which is all the transcript rows use.
 */
export interface BrandMarkProps {
  size?: number | string
  className?: string
  style?: React.CSSProperties
}

export type BrandMarkComponent = React.ComponentType<BrandMarkProps>

/**
 * Brand-id → mark registry for harness rows (subagents, questions). Ids are
 * declared by each harness's runtime catalog (`catalog.brand`); anything the
 * registry doesn't know — including user extension harnesses that haven't
 * declared a brand — gets the generic agent glyph.
 */
const BRAND_MARKS: Record<string, BrandMarkComponent> = {
  claude: Claude,
  cursor: Cursor,
  openai: OpenAI,
  radius: Radius,
  zlm: ZLM,
}

export function brandMarkFor(brand?: string): BrandMarkComponent {
  return (brand && BRAND_MARKS[brand.toLowerCase()]) || Bot
}
