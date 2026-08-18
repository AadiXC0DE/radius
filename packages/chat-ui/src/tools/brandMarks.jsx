import { Bot } from 'lucide-react';
import { Claude, Cursor, OpenAI, Radius, ZLM } from '@inspector/brand-icons';
/**
 * Brand-id → mark registry for harness rows (subagents, questions). Ids are
 * declared by each harness's runtime catalog (`catalog.brand`); anything the
 * registry doesn't know — including user extension harnesses that haven't
 * declared a brand — gets the generic agent glyph.
 */
const BRAND_MARKS = {
    claude: Claude,
    cursor: Cursor,
    openai: OpenAI,
    radius: Radius,
    zlm: ZLM,
};
export function brandMarkFor(brand) {
    return (brand && BRAND_MARKS[brand.toLowerCase()]) || Bot;
}
