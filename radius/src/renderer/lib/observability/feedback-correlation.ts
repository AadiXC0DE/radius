/** Keep only the most recent captured error ID, never the error content. */
export function createFeedbackCorrelation(now = Date.now) {
  let recent: { id: string; at: number } | undefined
  return {
    remember(id: string) { recent = { id, at: now() } },
    attach(event: { contexts?: { feedback?: { associated_event_id?: string } } }) {
      const feedback = event.contexts?.feedback
      if (feedback && !feedback.associated_event_id && recent && now() - recent.at < 15 * 60_000) {
        feedback.associated_event_id = recent.id
      }
    },
  }
}
