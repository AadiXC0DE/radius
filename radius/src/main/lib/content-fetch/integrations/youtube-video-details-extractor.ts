/**
 * YouTube video details — port of Dia's `YouTubeVideoDetails/v1.js`.
 * Reads `window.ytInitialPlayerResponse.videoDetails` directly.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface YouTubeVideoDetailsResponse {
  title: string
  author: string
  description: string
  viewCount: string
  publishDate: string | null
}

const YOUTUBE_VIDEO_DETAILS_JS = `(() => {
  if (!window.ytInitialPlayerResponse || !window.ytInitialPlayerResponse.videoDetails) {
    throw new Error('VALIDATION:Not on YouTube watch page');
  }
  const d = window.ytInitialPlayerResponse.videoDetails;
  const m = (window.ytInitialPlayerResponse.microformat && window.ytInitialPlayerResponse.microformat.playerMicroformatRenderer) || null;
  return {
    title: d.title || '',
    author: d.author || '',
    description: d.shortDescription || '',
    viewCount: d.viewCount || '',
    publishDate: m && m.publishDate ? m.publishDate : null,
  };
})()`

const INTEGRATION: Integration<YouTubeVideoDetailsResponse> = {
  name: 'youtube-video-details',
  version: 1,
  match(url: string): number | undefined {
    return /^https?:\/\/(www\.)?youtube\.com\/watch\?/.test(url) ? 90 : undefined
  },
  async run(ctx: IntegrationContext): Promise<YouTubeVideoDetailsResponse> {
    try {
      return await ctx.evaluateInPage<YouTubeVideoDetailsResponse>(YOUTUBE_VIDEO_DETAILS_JS)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.startsWith('VALIDATION:')) {
        throw new IntegrationError('VALIDATION', msg.slice('VALIDATION:'.length))
      }
      throw new IntegrationError('PARSING', msg)
    }
  },
  validate(response: unknown): YouTubeVideoDetailsResponse {
    if (!response || typeof response !== 'object') {
      throw new IntegrationError('VALIDATION', 'video details response not an object')
    }
    const r = response as Record<string, unknown>
    return {
      title: typeof r.title === 'string' ? r.title : '',
      author: typeof r.author === 'string' ? r.author : '',
      description: typeof r.description === 'string' ? r.description : '',
      viewCount: typeof r.viewCount === 'string' ? r.viewCount : '',
      publishDate: typeof r.publishDate === 'string' ? r.publishDate : null,
    }
  },
}

registerIntegration(INTEGRATION)

export const __test = { YOUTUBE_VIDEO_DETAILS_JS }
