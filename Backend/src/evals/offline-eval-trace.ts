import { AsyncLocalStorage } from 'node:async_hooks'

import type { AgentToolCall } from '../agent/agent-model-port.js'
import type {
  ProductEligibilityPolicy,
  ProductSearchIndex,
  SearchProductsInput,
} from '../agent/tools/product-tools.js'
import type { AgentToolExecutionContext } from '../agent/tools/agent-tool.js'
import type { ChatOperationalEvent } from '../observability/chat-operational-events.js'
import type {
  FaqSearchIndex,
  FaqSearchResult,
} from '../knowledge/faq-search.js'
import { sanitizeEvalEvidence } from './offline-eval-sanitization.js'

export type EvalGroundingDomainStatus =
  | 'not_consulted'
  | 'found'
  | 'not_found'
  | 'failed'

export interface EvalToolCallEvidence {
  readonly ordinal: number
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface EvalToolExecutionEvidence {
  readonly origin?: 'orchestrator_tool' | 'deterministic_tool'
  readonly ordinal: number
  readonly name: string
  readonly executed: boolean
  readonly authorization?: Extract<ChatOperationalEvent, { type: 'orchestrator_tool' | 'deterministic_tool' }>['authorization']
  readonly status: string
  readonly outcome:
    | 'found'
    | 'not_found'
    | 'rejected'
    | 'failed'
    | 'unknown'
}

export interface EvalIngredientResolutionEvidence {
  readonly terms: readonly string[]
  readonly resolvedIds: readonly string[]
  readonly unresolvedTerms: readonly string[]
}

export interface EvalProductSearchEvidence {
  readonly incompatibleIngredientIds: readonly string[]
  readonly resultProductIds: readonly number[]
}

export interface EvalFaqSearchEvidence {
  readonly sourceIds: readonly string[]
}

export interface EvalRuntimeTrace {
  readonly modelCalls: number
  readonly toolsRequested: readonly string[]
  readonly toolsExecuted: readonly string[]
  readonly toolCalls: readonly EvalToolCallEvidence[]
  readonly toolExecutions: readonly EvalToolExecutionEvidence[]
  readonly earlyCompletion?: {
    readonly reason: Extract<ChatOperationalEvent, { type: 'chat_service_early_completion' }>['reason']
  }
  readonly termination?: {
    readonly status: string
    readonly modelCalls: number
    readonly toolCalls: number
    readonly toolErrors: number
  }
  readonly completion?: EvalTurnCompletion
  readonly grounding: {
    readonly requirement:
      | 'not_required'
      | 'product'
      | 'faq'
      | 'any'
      | 'both'
    readonly product: EvalGroundingDomainStatus
    readonly faq: EvalGroundingDomainStatus
  }
  readonly ingredientResolutions: readonly EvalIngredientResolutionEvidence[]
  readonly productSearches: readonly EvalProductSearchEvidence[]
  readonly faqSearches: readonly EvalFaqSearchEvidence[]
}

type ServiceCompletion = Extract<ChatOperationalEvent, { type: 'chat_service_completed' }>
type CompletedCounts = Omit<Extract<ServiceCompletion, { status: 'success' }>, 'type' | 'requestId' | 'status'>

type CompletionIssue =
  | 'overlapping_turn' | 'wrong_execution' | 'before_start' | 'duplicate_start'
  | 'after_completion' | 'missing_start' | 'missing_completion' | 'runner_pending'
  | 'duplicate_early_marker' | 'duplicate_termination' | 'orchestrator_activity_after_termination'
  | 'orchestration_mismatch' | 'model_count_mismatch' | 'tool_count_mismatch'
  | 'tool_sequence_mismatch' | 'tool_result_failed' | 'unaccounted_lookup'

export interface EvalTurnCompletion {
  readonly turn: number
  readonly status: ServiceCompletion['status'] | 'missing'
  readonly counts?: CompletedCounts
  readonly issues: readonly CompletionIssue[]
}

interface TurnObservation {
  readonly requestId: string
  readonly issues: Set<CompletionIssue>
  started: boolean
  settled: boolean
  completion?: ServiceCompletion
}

function observedCountsIssues(trace: EvalRuntimeTrace, counts: CompletedCounts): CompletionIssue[] {
  const issues: CompletionIssue[] = []
  const orchestrated = trace.toolExecutions.filter(({ origin }) => origin === 'orchestrator_tool')
  const deterministic = trace.toolExecutions.filter(({ origin }) => origin === 'deterministic_tool')
  const { termination } = trace
  if (counts.flow === 'orchestrated'
    ? !termination || trace.earlyCompletion !== undefined ||
      !['ASSISTANT_RESPONSE', 'INSUFFICIENT_GROUNDING'].includes(termination.status)
    : termination !== undefined || counts.modelCalls !== 0 || counts.orchestratorToolCalls !== 0 ||
      (counts.flow === 'deterministic') !== (counts.deterministicToolCalls > 0) ||
      trace.grounding.requirement !== 'not_required' || trace.grounding.product !== 'not_consulted' ||
      trace.grounding.faq !== 'not_consulted') issues.push('orchestration_mismatch')
  if (counts.modelCalls !== trace.modelCalls ||
      !Number.isSafeInteger(counts.modelCalls) || counts.modelCalls < 0 ||
      (termination !== undefined && termination.modelCalls !== counts.modelCalls)) issues.push('model_count_mismatch')
  if (counts.orchestratorToolCalls !== orchestrated.length || counts.deterministicToolCalls !== deterministic.length ||
      trace.toolExecutions.length !== orchestrated.length + deterministic.length ||
      (termination !== undefined && termination.toolCalls !== counts.orchestratorToolCalls) ||
      trace.toolCalls.length !== orchestrated.length || trace.toolsRequested.length !== orchestrated.length) {
    issues.push('tool_count_mismatch')
  }
  const actuallyExecuted = trace.toolExecutions.filter(({ executed }) => executed)
  if (trace.faqSearches.length > actuallyExecuted.filter(({ name }) => name === 'search_faq').length ||
      (counts.flow !== 'orchestrated' && trace.productSearches.length > 0 &&
        !actuallyExecuted.some(({ name }) => name === 'search_products'))) issues.push('unaccounted_lookup')
  if (trace.toolExecutions.some((item, index) => item.ordinal !== index + 1 || item.authorization === undefined ||
      (item.executed && item.authorization !== 'authorized') ||
      (!item.executed && (item.outcome === 'found' || item.outcome === 'not_found'))) ||
      trace.toolCalls.some((item, index) => item.ordinal !== index + 1 || item.name !== trace.toolsRequested[index] ||
        (orchestrated[index]?.authorization !== 'unavailable' && item.name !== orchestrated[index]?.name)) ||
      actuallyExecuted.length !== trace.toolsExecuted.length ||
      actuallyExecuted.some(({ name }, index) => name !== trace.toolsExecuted[index])) issues.push('tool_sequence_mismatch')
  if (trace.toolExecutions.some(({ outcome }) => outcome === 'failed')) issues.push('tool_result_failed')
  return issues
}

export function hasCompleteTurnEvidence(trace: EvalRuntimeTrace, turn: number) {
  const completion = trace.completion
  return completion?.status === 'success' && completion.turn === turn && completion.issues.length === 0 &&
    completion.counts !== undefined && observedCountsIssues(trace, completion.counts).length === 0
}

const emptyGrounding: EvalRuntimeTrace['grounding'] = {
  requirement: 'not_required',
  product: 'not_consulted',
  faq: 'not_consulted',
}

function safeArguments(toolCall: AgentToolCall) {
  let value: unknown
  try {
    value = JSON.parse(toolCall.function.arguments) as unknown
  } catch {
    return {}
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }

  const input = value as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const key of [
    'query',
    'limit',
    'productId',
    'category',
    'subcategory',
    'maxPrice',
    'requireInStock',
    'incompatibleIngredientIds',
  ]) {
    const field = input[key]
    if (typeof field === 'string') {
      output[key] = field
    } else if (typeof field === 'number' || typeof field === 'boolean') {
      output[key] = field
    } else if (
      Array.isArray(field) &&
      field.every(
        (item) => typeof item === 'string' || typeof item === 'number',
      )
    ) {
      output[key] = field
    }
  }
  return sanitizeEvalEvidence(output)
}

export class OfflineEvalTraceCollector {
  private readonly executionContext = new AsyncLocalStorage<TurnObservation>()
  private observation?: TurnObservation
  private readonly observations = new Map<number, TurnObservation>()
  private detachedActivity = false
  private turnIndex = -1
  private modelCallCount = 0
  private requestedToolCalls: EvalToolCallEvidence[] = []
  private toolExecutions: EvalToolExecutionEvidence[] = []
  private earlyCompletion: EvalRuntimeTrace['earlyCompletion']
  private termination: EvalRuntimeTrace['termination']
  private grounding = emptyGrounding
  private ingredientResolutions: EvalIngredientResolutionEvidence[] = []
  private productSearches: EvalProductSearchEvidence[] = []
  private faqSearches: EvalFaqSearchEvidence[] = []

  get currentTurn() {
    return this.turnIndex
  }

  beginTurn() {
    this.detachedActivity = this.observation?.settled === false
    this.observation = undefined
    this.turnIndex += 1
    this.modelCallCount = 0
    this.requestedToolCalls = []
    this.toolExecutions = []
    this.earlyCompletion = undefined
    this.termination = undefined
    this.grounding = emptyGrounding
    this.ingredientResolutions = []
    this.productSearches = []
    this.faqSearches = []
  }

  async observeTurn<T>(requestId: string, execute: () => Promise<T>): Promise<T> {
    const issues = new Set<CompletionIssue>()
    if (this.observation || this.detachedActivity || this.turnIndex < 0) issues.add('overlapping_turn')
    for (const previous of this.observations.values()) {
      if (previous.requestId === requestId) {
        previous.issues.add('wrong_execution')
        issues.add('wrong_execution')
      }
    }
    const observation: TurnObservation = { requestId, issues, started: false, settled: false }
    this.observation = observation
    this.observations.set(this.turnIndex, observation)
    try {
      return await this.executionContext.run(observation, execute)
    } finally {
      observation.settled = true
    }
  }

  private acceptsActivity(requestId?: string) {
    const observation = this.observation
    const context = this.executionContext.getStore()
    if (!observation) {
      if (context) {
        context.issues.add('after_completion')
        this.detachedActivity = true
      }
      return !context
    }
    if (context !== observation || (requestId !== undefined && requestId !== observation.requestId)) {
      if (context && context !== observation) context.issues.add('after_completion')
      observation.issues.add('wrong_execution')
      return false
    }
    if (observation.completion || observation.settled) {
      observation.issues.add('after_completion')
      return false
    }
    return true
  }

  private acceptsStartedActivity() {
    if (!this.acceptsActivity()) return false
    if (this.observation && !this.observation.started) {
      this.observation.issues.add('before_start')
      return false
    }
    return true
  }

  recordModelCall(toolCalls: readonly AgentToolCall[]) {
    if (!this.acceptsStartedActivity()) return
    if (this.termination) this.observation?.issues.add('orchestrator_activity_after_termination')
    this.modelCallCount += 1
    const firstOrdinal = this.requestedToolCalls.length + 1
    this.requestedToolCalls.push(
      ...toolCalls.map((toolCall, index) => ({
        ordinal: firstOrdinal + index,
        name: sanitizeEvalEvidence(toolCall.function.name),
        arguments: safeArguments(toolCall),
      })),
    )
  }

  recordOperationalEvent(event: ChatOperationalEvent) {
    if (event.type === 'execution_started' || event.type === 'execution_completed' ||
        event.type === 'admission_rejected' || event.type === 'model_usage') return
    if (!this.acceptsActivity(event.requestId)) return
    const observation = this.observation
    if (event.type === 'chat_service_started') {
      if (observation?.started) observation.issues.add('duplicate_start')
      if (observation) observation.started = true
      return
    }
    if (event.type === 'chat_service_completed') {
      if (observation) observation.completion = event
      return
    }
    if (!this.acceptsStartedActivity()) return
    if (event.type === 'chat_service_early_completion') {
      if (this.earlyCompletion) observation?.issues.add('duplicate_early_marker')
      this.earlyCompletion = sanitizeEvalEvidence({
        reason: event.reason,
      })
      return
    }
    if (event.type === 'orchestrator_tool' || event.type === 'deterministic_tool') {
      if (event.type === 'orchestrator_tool' && this.termination) observation?.issues.add('orchestrator_activity_after_termination')
      this.toolExecutions.push(
        sanitizeEvalEvidence({
          ordinal: event.ordinal,
          origin: event.type,
          name: event.toolName,
          executed: event.executed,
          authorization: event.authorization,
          status: event.status,
          outcome: event.outcome,
        }),
      )
      return
    }
    if (event.type !== 'orchestrator_termination') return
    if (this.termination) observation?.issues.add('duplicate_termination')
    this.grounding = {
      requirement: event.groundingRequirement,
      product: event.productGrounding,
      faq: event.faqGrounding,
    }
    this.termination = sanitizeEvalEvidence({
      status: event.status,
      modelCalls: event.modelCalls,
      toolCalls: event.toolCalls,
      toolErrors: event.toolErrors,
    })
  }

  recordIngredientResolution(
    terms: readonly string[],
    result: {
      resolvedIds: readonly string[]
      unresolvedTerms: readonly string[]
    },
  ) {
    if (!this.acceptsStartedActivity()) return
    if (terms.length === 0) return
    this.ingredientResolutions.push(
      sanitizeEvalEvidence({
        terms: [...terms],
        resolvedIds: [...result.resolvedIds],
        unresolvedTerms: [...result.unresolvedTerms],
      }),
    )
  }

  recordProductSearch(
    input: SearchProductsInput,
    resultProductIds: readonly number[],
    effectiveIncompatibleIngredientIds?: readonly string[],
  ) {
    if (!this.acceptsStartedActivity()) return
    this.productSearches.push(
      sanitizeEvalEvidence({
        incompatibleIngredientIds: [
          ...(effectiveIncompatibleIngredientIds ??
            input.incompatibleIngredientIds ??
            []),
        ],
        resultProductIds: [...resultProductIds],
      }),
    )
  }

  recordFaqSearch(results: readonly FaqSearchResult[]) {
    if (!this.acceptsStartedActivity()) return
    this.faqSearches.push(
      sanitizeEvalEvidence({
        sourceIds: results.map((result) => result.sourceId),
      }),
    )
  }

  snapshot(responseRequestId?: string): EvalRuntimeTrace {
    const trace: EvalRuntimeTrace = {
      modelCalls: this.modelCallCount,
      toolsRequested: this.requestedToolCalls.map((call) => call.name),
      toolsExecuted: this.toolExecutions
        .filter((execution) => execution.executed)
        .map((execution) => execution.name),
      toolCalls: this.requestedToolCalls.map((call) => ({
        ordinal: call.ordinal,
        name: call.name,
        arguments: { ...call.arguments },
      })),
      toolExecutions: this.toolExecutions.map((execution) => ({
        ...execution,
      })),
      ...(this.earlyCompletion === undefined
        ? {}
        : { earlyCompletion: { ...this.earlyCompletion } }),
      ...(this.termination === undefined
        ? {}
        : { termination: { ...this.termination } }),
      grounding: { ...this.grounding },
      ingredientResolutions: this.ingredientResolutions.map((item) => ({
        terms: [...item.terms],
        resolvedIds: [...item.resolvedIds],
        unresolvedTerms: [...item.unresolvedTerms],
      })),
      productSearches: this.productSearches.map((item) => ({
        incompatibleIngredientIds: [...item.incompatibleIngredientIds],
        resultProductIds: [...item.resultProductIds],
      })),
      faqSearches: this.faqSearches.map((item) => ({
        sourceIds: [...item.sourceIds],
      })),
    }
    const observation = this.observation
    if (!observation) return trace
    const event = observation.completion
    const issues = new Set(observation.issues)
    if (!observation.started) issues.add('missing_start')
    if (!event) issues.add('missing_completion')
    if (!observation.settled) issues.add('runner_pending')
    if (responseRequestId !== undefined && responseRequestId !== observation.requestId) issues.add('wrong_execution')
    const counts = event?.status === 'success'
      ? {
          flow: event.flow,
          modelCalls: event.modelCalls,
          orchestratorToolCalls: event.orchestratorToolCalls,
          deterministicToolCalls: event.deterministicToolCalls,
        } : undefined
    if (counts) observedCountsIssues(trace, counts).forEach((issue) => issues.add(issue))
    return {
      ...trace,
      completion: { turn: this.turnIndex, status: event?.status ?? 'missing',
        ...(counts ? { counts } : {}), issues: [...issues] },
    }
  }

  reconcile(trace: EvalRuntimeTrace): EvalRuntimeTrace {
    const completion = trace.completion
    if (!completion) return trace
    const laterIssues = this.observations.get(completion.turn)?.issues ?? []
    return { ...trace, completion: { ...completion, issues: [...new Set([...completion.issues, ...laterIssues])] } }
  }
}

export function createTracedProductSearchIndex(
  index: ProductSearchIndex,
  trace: OfflineEvalTraceCollector,
): ProductSearchIndex {
  return {
    size: index.size,
    products: index.products,
    ingredientIds: index.ingredientIds,
    findById: (id) => index.findById(id),
    resolveIngredientTerms(terms) {
      const result = index.resolveIngredientTerms(terms)
      trace.recordIngredientResolution(terms, result)
      return result
    },
    search(
      input: SearchProductsInput,
      policy: ProductEligibilityPolicy,
      context: AgentToolExecutionContext,
    ) {
      const results = index.search(input, policy, context)
      trace.recordProductSearch(
        input,
        results.map((result) => result.id),
        policy.appliedIncompatibleIngredientIds(context),
      )
      return results
    },
  }
}

export function createTracedFaqSearchIndex(
  index: FaqSearchIndex,
  trace: OfflineEvalTraceCollector,
): FaqSearchIndex {
  return {
    size: index.size,
    searchFaq(query, limit) {
      const results = index.searchFaq(query, limit)
      trace.recordFaqSearch(results)
      return results
    },
  }
}
