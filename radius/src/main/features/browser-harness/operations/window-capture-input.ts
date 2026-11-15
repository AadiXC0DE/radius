// Widest frame `browser_window_capture` stores, in pixels. A run keeps one
// frame per tool call; 1600 keeps tab titles and page text legible to a judge
// without storing Retina-sized images.
export const DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH = 1600
const MIN_PIXEL_WIDTH = 640
const MAX_PIXEL_WIDTH = 3840

export function parseWindowCaptureInput(input: unknown): { maxPixelWidth: number } {
  const raw = input && typeof input === 'object' ? (input as { maxPixelWidth?: unknown }).maxPixelWidth : undefined
  const requested = typeof raw === 'number' ? raw : Number.NaN
  if (!Number.isFinite(requested)) return { maxPixelWidth: DEFAULT_WINDOW_CAPTURE_MAX_PIXEL_WIDTH }
  return { maxPixelWidth: Math.min(MAX_PIXEL_WIDTH, Math.max(MIN_PIXEL_WIDTH, Math.round(requested))) }
}
