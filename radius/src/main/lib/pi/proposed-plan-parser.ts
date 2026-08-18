export type ProposedPlanSegment =
  | { type: 'normal'; text: string }
  | { type: 'plan_start' }
  | { type: 'plan_delta'; text: string }
  | { type: 'plan_end' }

export type ProposedPlanParserState = {
  activePlan: boolean
  detectTag: boolean
  lineBuffer: string
}

export type ProposedPlanStreamState = {
  parser: ProposedPlanParserState
  planText: string
  pendingVisibleText: string
  emittedVisibleText: boolean
}

const PROPOSED_PLAN_OPEN_TAG = '<proposed_plan>'
const PROPOSED_PLAN_CLOSE_TAG = '</proposed_plan>'

export function createProposedPlanParserState(): ProposedPlanParserState {
  return {
    activePlan: false,
    detectTag: true,
    lineBuffer: '',
  }
}

export function createProposedPlanStreamState(): ProposedPlanStreamState {
  return {
    parser: createProposedPlanParserState(),
    planText: '',
    pendingVisibleText: '',
    emittedVisibleText: false,
  }
}

function isProposedPlanTagPrefix(slug: string): boolean {
  const trimmed = slug.trimEnd()
  return PROPOSED_PLAN_OPEN_TAG.startsWith(trimmed) ||
    PROPOSED_PLAN_CLOSE_TAG.startsWith(trimmed)
}

function pushProposedPlanText(
  state: ProposedPlanParserState,
  segments: ProposedPlanSegment[],
  text: string,
): void {
  if (!text) return
  const type = state.activePlan ? 'plan_delta' : 'normal'
  const last = segments[segments.length - 1]
  if (last?.type === type) {
    last.text += text
    return
  }
  segments.push({ type, text })
}

function finishProposedPlanLine(
  state: ProposedPlanParserState,
  segments: ProposedPlanSegment[],
): void {
  const line = state.lineBuffer
  state.lineBuffer = ''
  const withoutNewline = line.endsWith('\n') ? line.slice(0, -1) : line
  const slug = withoutNewline.trimStart().trimEnd()

  if (!state.activePlan && slug === PROPOSED_PLAN_OPEN_TAG) {
    segments.push({ type: 'plan_start' })
    state.activePlan = true
    state.detectTag = true
    return
  }

  if (state.activePlan && slug === PROPOSED_PLAN_CLOSE_TAG) {
    segments.push({ type: 'plan_end' })
    state.activePlan = false
    state.detectTag = true
    return
  }

  state.detectTag = true
  pushProposedPlanText(state, segments, line)
}

export function parseProposedPlanDelta(
  state: ProposedPlanParserState,
  delta: string,
): ProposedPlanSegment[] {
  const segments: ProposedPlanSegment[] = []
  let run = ''

  for (const ch of delta) {
    if (state.detectTag) {
      if (run) {
        pushProposedPlanText(state, segments, run)
        run = ''
      }
      state.lineBuffer += ch
      if (ch === '\n') {
        finishProposedPlanLine(state, segments)
        continue
      }
      const slug = state.lineBuffer.trimStart()
      if (!slug || isProposedPlanTagPrefix(slug)) {
        continue
      }
      const buffered = state.lineBuffer
      state.lineBuffer = ''
      state.detectTag = false
      pushProposedPlanText(state, segments, buffered)
      continue
    }

    run += ch
    if (ch === '\n') {
      pushProposedPlanText(state, segments, run)
      run = ''
      state.detectTag = true
    }
  }

  if (run) {
    pushProposedPlanText(state, segments, run)
  }

  return segments
}

export function finishProposedPlanParser(state: ProposedPlanParserState): ProposedPlanSegment[] {
  const segments: ProposedPlanSegment[] = []
  if (state.lineBuffer) {
    finishProposedPlanLine(state, segments)
  }
  if (state.activePlan) {
    segments.push({ type: 'plan_end' })
    state.activePlan = false
  }
  state.detectTag = true
  return segments
}

export function parseProposedPlanText(text: string): {
  visibleText: string
  planText: string
  sawPlanBlock: boolean
} {
  const state = createProposedPlanParserState()
  const segments = [
    ...parseProposedPlanDelta(state, text),
    ...finishProposedPlanParser(state),
  ]
  let visibleText = ''
  let planText = ''
  let sawPlanBlock = false

  for (const segment of segments) {
    if (segment.type === 'normal') {
      visibleText += segment.text
    } else if (segment.type === 'plan_start') {
      sawPlanBlock = true
      planText = ''
    } else if (segment.type === 'plan_delta') {
      planText += segment.text
    }
  }

  return { visibleText, planText, sawPlanBlock }
}
