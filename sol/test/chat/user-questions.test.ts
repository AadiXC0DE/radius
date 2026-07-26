import test from 'node:test'
import assert from 'node:assert/strict'

import type { AgentQuestion } from '@inspector/chat-core'
import {
  awaitPermissionDecision,
  resolvePermissionReply,
} from '../../src/main/lib/agent-runtime/permission-router.ts'
import {
  buildQuestionPermissionRequest,
  mapQuestionReply,
  parseAgentQuestions,
  QUESTION_PROMPT_DECISIONS,
} from '../../src/main/lib/agent-runtime/user-questions.ts'
import { journalSafePermissionAnswers } from '../../src/main/lib/chat/permission-reply-persistence.ts'

const QUESTIONS: AgentQuestion[] = [
  {
    question: 'Which library?',
    header: 'Library',
    options: [{ label: 'date-fns' }, { label: 'dayjs' }],
  },
  {
    question: 'Which features?',
    header: 'Features',
    options: [{ label: 'Parsing' }, { label: 'Formatting' }],
    multiSelect: true,
  },
]

test('router passes answers through on non-deny decisions and strips them on deny', async () => {
  const allowPending = awaitPermissionDecision({
    requestId: 'req-a',
    permissionId: 'perm-a',
    decisions: QUESTION_PROMPT_DECISIONS,
  })
  resolvePermissionReply({
    requestId: 'req-a',
    permissionId: 'perm-a',
    decision: 'allow_once',
    answers: { 'Which library?': 'dayjs' },
  })
  assert.deepEqual(await allowPending, {
    decision: 'allow_once',
    guidance: undefined,
    answers: { 'Which library?': 'dayjs' },
  })

  const denyPending = awaitPermissionDecision({
    requestId: 'req-b',
    permissionId: 'perm-b',
    decisions: QUESTION_PROMPT_DECISIONS,
  })
  resolvePermissionReply({
    requestId: 'req-b',
    permissionId: 'perm-b',
    decision: 'deny',
    guidance: 'let me think',
    answers: { 'Which library?': 'dayjs' },
  })
  assert.deepEqual(await denyPending, {
    decision: 'deny',
    guidance: 'let me think',
    answers: undefined,
  })
})

test('router collapses decisions outside the advertised set to deny', async () => {
  const pending = awaitPermissionDecision({
    requestId: 'req-c',
    permissionId: 'perm-c',
    decisions: QUESTION_PROMPT_DECISIONS,
  })
  resolvePermissionReply({
    requestId: 'req-c',
    permissionId: 'perm-c',
    // Question cards never advertise allow_always; a stale renderer
    // sending it must not fabricate an answered outcome.
    decision: 'allow_always',
    answers: { 'Which library?': 'dayjs' },
  })
  const result = await pending
  assert.equal(result.decision, 'deny')
  assert.equal(result.answers, undefined)
})

test('router auto-resolves provider-timed questions and drops late replies', async () => {
  const pending = awaitPermissionDecision({
    requestId: 'req-timeout',
    permissionId: 'perm-timeout',
    decisions: QUESTION_PROMPT_DECISIONS,
    timeoutMs: 0,
  })
  assert.deepEqual(await pending, { decision: 'deny', timedOut: true })
  resolvePermissionReply({
    requestId: 'req-timeout',
    permissionId: 'perm-timeout',
    decision: 'allow_once',
    answers: { 'Which library?': 'dayjs' },
  })
})

test('mapQuestionReply outcomes', () => {
  assert.deepEqual(
    mapQuestionReply(
      {
        decision: 'allow_once',
        answers: { 'Which library?': 'dayjs', 'Which features?': 'Parsing, Formatting' },
      },
      QUESTIONS,
    ),
    {
      type: 'answered',
      answers: { 'Which library?': 'dayjs', 'Which features?': 'Parsing, Formatting' },
    },
  )
  assert.deepEqual(
    mapQuestionReply({ decision: 'allow_once', answers: { 'Which library?': 'dayjs' } }, QUESTIONS),
    { type: 'declined' },
    'a missing answer collapses to declined',
  )
  assert.deepEqual(
    mapQuestionReply({ decision: 'allow_once' }, QUESTIONS),
    { type: 'declined' },
  )
  assert.deepEqual(
    mapQuestionReply({ decision: 'deny', guidance: 'tell me more' }, QUESTIONS),
    { type: 'chat', text: 'tell me more' },
  )
  assert.deepEqual(
    mapQuestionReply({ decision: 'deny' }, QUESTIONS),
    { type: 'declined' },
  )
})

test('stable answer keys map replies while secret values stay out of the journal', () => {
  const questions: AgentQuestion[] = [
    { question: 'Choose a layout', answerKey: 'layout', header: 'Layout', options: [{ label: 'Editorial' }] },
    { question: 'Enter token', answerKey: 'token', header: 'Token', options: [], isSecret: true },
  ]
  const answers = { layout: 'Editorial', token: 'transient-secret' }
  assert.deepEqual(mapQuestionReply({ decision: 'allow_once', answers }, questions), {
    type: 'answered',
    answers,
  })
  assert.deepEqual(journalSafePermissionAnswers(answers, {
    kind: 'question',
    questions,
  }), { layout: 'Editorial' })
  assert.equal(journalSafePermissionAnswers({ token: 'transient-secret' }, {
    kind: 'question',
    questions: [questions[1]],
  }), undefined)
})

test('parseAgentQuestions accepts the SDK shape and rejects unusable input', () => {
  const parsed = parseAgentQuestions({
    questions: [
      {
        question: '  Which library?  ',
        header: ' Library ',
        options: [
          { label: 'date-fns', description: 'Functional' },
          { label: 'dayjs' },
        ],
        multiSelect: false,
      },
    ],
  })
  assert.deepEqual(parsed, [
    {
      question: 'Which library?',
      header: 'Library',
      options: [
        { label: 'date-fns', description: 'Functional' },
        { label: 'dayjs', description: undefined },
      ],
      multiSelect: false,
    },
  ])

  assert.equal(parseAgentQuestions({}), null)
  assert.equal(parseAgentQuestions({ questions: [] }), null)
  assert.equal(parseAgentQuestions({ questions: [{ question: 'q', header: 'h' }] }), null)
  assert.equal(
    parseAgentQuestions({ questions: [{ question: 'q', header: 'h', options: [] }] }),
    null,
  )
  assert.equal(
    parseAgentQuestions({ questions: [{ question: '', header: 'h', options: [{ label: 'a' }] }] }),
    null,
  )
  assert.equal(
    parseAgentQuestions({ questions: [{ question: 'q', header: 'h', options: [{ label: '' }] }] }),
    null,
  )
})

test('buildQuestionPermissionRequest defaults the summary and marks the kind', () => {
  const request = buildQuestionPermissionRequest({
    permissionId: 'perm-d',
    requestId: 'req-d',
    provider: 'claude-code',
    questions: QUESTIONS,
  })
  assert.equal(request.kind, 'question')
  assert.equal(request.summary, 'Which library?')
  assert.equal(request.questions, QUESTIONS)
  assert.deepEqual(request.decisions.map((decision) => decision.id), ['allow_once', 'deny'])
})
