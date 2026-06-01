/**
 * YouTube transcript integration — port of Dia's `YouTubeTranscript/v4.js`.
 * DOM-poll + click pattern: open the transcript pane, then walk
 * `ytd-transcript-segment-renderer` nodes.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface YouTubeTranscriptResponse {
  hasTranscript: boolean
  languageCode: string | null
  transcript: string | null
}

const YOUTUBE_TRANSCRIPT_JS = `(async () => {
  const WAIT_TIMEOUT_MS = 4000;
  const POLL_INTERVAL_MS = 150;
  if (!window.ytInitialPlayerResponse) {
    throw new Error('VALIDATION:Not on YouTube watch page');
  }
  const waitFor = async (sel) => {
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const el = document.querySelector(sel);
      if (el) return el;
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
    throw new Error('NOT_FOUND:waitFor:' + sel);
  };
  const transcriptButton = await waitFor(
    'div.ytd-video-description-transcript-section-renderer button'
  );
  transcriptButton.click();
  const transcriptRoot = await waitFor('div#content.ytd-transcript-renderer');
  const segments = transcriptRoot.querySelectorAll(
    'ytd-transcript-segment-renderer'
  );
  const lines = [];
  for (const seg of segments) {
    const ts = seg.querySelector('.segment-timestamp');
    const text = seg.querySelector('.segment-text');
    const tsText = ts && ts.textContent ? ts.textContent.trim() : '';
    const txt = text && text.textContent ? text.textContent.trim() : '';
    if (txt) lines.push(tsText ? '[' + tsText + '] ' + txt : txt);
  }
  return {
    hasTranscript: Boolean(lines.length),
    languageCode: transcriptRoot.getAttribute('lang') || null,
    transcript: lines.join('\\n') || null,
  };
})()`

const YOUTUBE_TRANSCRIPT_INTEGRATION: Integration<YouTubeTranscriptResponse> = {
  name: 'youtube-transcript',
  version: 4,
  match(url: string): number | undefined {
    return /^https?:\/\/(www\.)?youtube\.com\/watch\?/.test(url) ? 100 : undefined
  },
  async run(ctx: IntegrationContext): Promise<YouTubeTranscriptResponse> {
    try {
      const result = await ctx.evaluateInPage<YouTubeTranscriptResponse>(
        YOUTUBE_TRANSCRIPT_JS,
        { timeoutMs: 6000 },
      )
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.startsWith('VALIDATION:')) {
        throw new IntegrationError('VALIDATION', msg.slice('VALIDATION:'.length))
      }
      if (msg.startsWith('NOT_FOUND:')) {
        throw new IntegrationError('NOT_FOUND', msg.slice('NOT_FOUND:'.length))
      }
      throw new IntegrationError('PARSING', msg)
    }
  },
  validate(response: unknown): YouTubeTranscriptResponse {
    if (!response || typeof response !== 'object') {
      throw new IntegrationError('VALIDATION', 'transcript response is not an object')
    }
    const r = response as Partial<YouTubeTranscriptResponse>
    if (typeof r.hasTranscript !== 'boolean') {
      throw new IntegrationError('VALIDATION', 'hasTranscript must be a boolean')
    }
    if (r.transcript !== null && typeof r.transcript !== 'string') {
      throw new IntegrationError('VALIDATION', 'transcript must be string|null')
    }
    if (r.languageCode !== null && typeof r.languageCode !== 'string') {
      throw new IntegrationError('VALIDATION', 'languageCode must be string|null')
    }
    return r as YouTubeTranscriptResponse
  },
}

registerIntegration(YOUTUBE_TRANSCRIPT_INTEGRATION)

export const __test = { YOUTUBE_TRANSCRIPT_JS }
