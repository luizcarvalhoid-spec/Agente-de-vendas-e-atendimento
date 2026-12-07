import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChatOperationalEvent } from '../src/observability/chat-operational-events.js'
import { hasCompleteTurnEvidence, OfflineEvalTraceCollector } from '../src/evals/offline-eval-trace.js'

const id = 'eval-request-1'
const start = { type: 'chat_service_started', requestId: id } as const
const direct = {
  type: 'chat_service_completed', requestId: id, status: 'success', flow: 'direct',
  modelCalls: 0, orchestratorToolCalls: 0, deterministicToolCalls: 0,
} as const
const orchestratorEnd = {
  type: 'orchestrator_termination', requestId: id, status: 'ASSISTANT_RESPONSE',
  modelCalls: 1, toolCalls: 1, toolErrors: 0, inputTokens: 0, outputTokens: 0,
  totalTokens: 0, usageComplete: true, groundingRequirement: 'faq',
  productGrounding: 'not_consulted', faqGrounding: 'not_found',
} as const
const faq = {
  type: 'orchestrator_tool', requestId: id, ordinal: 1, toolName: 'search_faq',
  executed: true, authorization: 'authorized', status: 'ok', outcome: 'not_found',
} as const
const call = { id: 'faq', type: 'function', function: { name: 'search_faq', arguments: '{}' } } as const
const orchestrated = { ...direct, flow: 'orchestrated', modelCalls: 1, orchestratorToolCalls: 1 } as const

type Action = ChatOperationalEvent | 'model_request'
async function observe(actions: readonly Action[]) {
  const collector = new OfflineEvalTraceCollector()
  collector.beginTurn()
  await collector.observeTurn(id, async () => {
    for (const action of actions) {
      if (action === 'model_request') collector.recordModelCall([call])
      else collector.recordOperationalEvent(action)
    }
  })
  return collector.snapshot()
}

test('REF-04D closure proves absence only within a matching completed execution', async (t) => {
  const complete = await observe([start, direct])
  assert(hasCompleteTurnEvidence(complete, 0))
  assert(!hasCompleteTurnEvidence(complete, 1))
  const serialized = JSON.parse(JSON.stringify(complete))
  assert(hasCompleteTurnEvidence(serialized, 0))
  assert(!JSON.stringify(serialized).includes(id))
  assert(!hasCompleteTurnEvidence({
    ...complete, completion: undefined, earlyCompletion: { reason: 'clinical_boundary' },
  }, 0))

  for (const [issue, actions] of [
    ['missing_completion', [start]],
    ['missing_start', [direct]],
    ['duplicate_start', [start, start, direct]],
    ['after_completion', [start, direct, direct]],
    ['after_completion', [start, direct, 'model_request']],
    ['wrong_execution', [start, { ...direct, requestId: 'other' }]],
    ['model_count_mismatch', [start, 'model_request', direct]],
    ['tool_count_mismatch', [start, 'model_request', orchestratorEnd, orchestrated]],
    ['orchestration_mismatch', [start, 'model_request', faq, orchestrated]],
    ['tool_sequence_mismatch', [start, 'model_request', { ...faq, ordinal: 2 }, orchestratorEnd, orchestrated]],
    ['duplicate_termination', [start, 'model_request', faq, orchestratorEnd, orchestratorEnd, orchestrated]],
    ['orchestrator_activity_after_termination', [start, 'model_request', orchestratorEnd, faq, orchestrated]],
    ['tool_result_failed', [start, 'model_request', { ...faq, outcome: 'failed', status: 'execution_failed' }, orchestratorEnd, orchestrated]],
  ] as const) {
    await t.test(issue, async () => {
      const trace = await observe(actions)
      assert(trace.completion?.issues.some((observed) => observed === issue))
      assert(!hasCompleteTurnEvidence(trace, 0))
    })
  }
})

test('REF-04D reconciles orchestrator requests and deterministic attempts independently', async () => {
  const deterministic = { ...faq, type: 'deterministic_tool' } as const
  const observed = await observe([start, deterministic, { ...direct, flow: 'deterministic', deterministicToolCalls: 1 }])
  assert(hasCompleteTurnEvidence(observed, 0))
  assert.deepEqual(observed.toolsRequested, [])
  assert.deepEqual(observed.toolsExecuted, ['search_faq'])
  const processed = await observe([start, 'model_request', faq, orchestratorEnd, orchestrated])
  assert(hasCompleteTurnEvidence(processed, 0))
  assert.deepEqual(processed.toolsRequested, ['search_faq'])
  assert.deepEqual(processed.toolsExecuted, ['search_faq'])
  const blocked = await observe([start, 'model_request',
    { ...faq, authorization: 'blocked', executed: false, status: 'not_authorized', outcome: 'rejected' },
    { ...orchestratorEnd, toolErrors: 1 }, orchestrated])
  assert(hasCompleteTurnEvidence(blocked, 0))
  assert.deepEqual(blocked.toolsRequested, ['search_faq'])
  assert.deepEqual(blocked.toolsExecuted, [])
  const dropped = await observe([start, { ...direct, flow: 'deterministic', deterministicToolCalls: 1 }])
  assert(!hasCompleteTurnEvidence(dropped, 0))
})

test('REF-04D marks partial and cross-turn activity without transferring counters', async () => {
  const collector = new OfflineEvalTraceCollector()
  let allowLateActivity!: () => void
  let lateActivity!: Promise<void>
  const trigger = new Promise<void>((resolve) => { allowLateActivity = resolve })
  collector.beginTurn()
  await collector.observeTurn(id, async () => {
    collector.recordOperationalEvent(start)
    lateActivity = trigger.then(() => collector.recordModelCall([call]))
    collector.recordOperationalEvent(direct)
    assert(collector.snapshot().completion?.issues.includes('runner_pending'))
  })
  const first = collector.snapshot()
  assert(hasCompleteTurnEvidence(first, 0))
  collector.beginTurn()
  const nextId = 'eval-request-2'
  await collector.observeTurn(nextId, async () => {
    collector.recordOperationalEvent({ ...start, requestId: nextId })
    allowLateActivity()
    await lateActivity
    collector.recordOperationalEvent({ ...direct, requestId: nextId })
  })
  const second = collector.snapshot(nextId)
  assert.deepEqual(second.toolsRequested, [])
  assert(second.completion?.issues.includes('wrong_execution'))
  assert(!hasCompleteTurnEvidence(second, 1))
  assert(!hasCompleteTurnEvidence(collector.reconcile(first), 0))
  assert(collector.reconcile(first).completion?.issues.includes('after_completion'))
})

test('REF-04D invalidates reused request identity across turns', async () => {
  const collector = new OfflineEvalTraceCollector()
  const run = async () => {
    collector.beginTurn()
    await collector.observeTurn(id, async () => {
      collector.recordOperationalEvent(start)
      collector.recordOperationalEvent(direct)
    })
    return collector.snapshot(id)
  }
  const first = await run()
  assert(hasCompleteTurnEvidence(first, 0))
  const second = await run()
  assert(!hasCompleteTurnEvidence(second, 1))
  assert(!hasCompleteTurnEvidence(collector.reconcile(first), 0))
})
