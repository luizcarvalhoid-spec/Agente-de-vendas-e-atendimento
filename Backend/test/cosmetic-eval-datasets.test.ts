import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getProductDetailsInputSchema, searchProductsToolInputSchema } from '../src/agent/tools/product-tools.js'
import { searchFaqToolInputSchema } from '../src/agent/tools/search-faq-tool.js'
import { loadCatalogRepository } from '../src/catalog/catalog-repository.js'
import { loadFaqDocuments } from '../src/knowledge/faq-content-loader.js'
import { cosmeticEvalScripts, createCosmeticScriptModel } from '../src/evals/cosmetic-eval-model.js'
import { loadEvalDataset } from '../src/evals/eval-loader.js'
import { loadHumanEvalRubric } from '../src/evals/human-eval-rubric.js'
import { buildHumanReviewPackage, buildHumanReviewTemplate, loadHumanConversationSample } from '../src/evals/human-review-package.js'
import { COSMETIC_EVAL_DATASETS, HISTORICAL_OFFLINE_EVAL_DATASETS, resolveLocalEvalDataset, resolveOfflineEvalDataset, runOfflineEvalDataset } from '../src/evals/offline-eval-runner.js'
import { OfflineEvalTraceCollector } from '../src/evals/offline-eval-trace.js'
import type { AgentModelInput } from '../src/agent/agent-model-port.js'

const datasetIds = Object.keys(COSMETIC_EVAL_DATASETS)
const datasets = Promise.all(datasetIds.map((id) => loadEvalDataset(resolveLocalEvalDataset(id))))
const datasetRuns = async () => Promise.all((await datasets).map((dataset) => runOfflineEvalDataset(dataset, { evaluateAssertions: true })))

test('REF-03 validates authored scenarios, canonical references and tool script coverage', async () => {
  const [loaded, catalog, faqs] = await Promise.all([datasets, loadCatalogRepository(), loadFaqDocuments()])
  const sourceIds = new Set(faqs.map(({ sourceId }) => sourceId))
  const allCases = loaded.flatMap((dataset) => dataset.data.cases)
  assert.deepEqual(loaded.map(({ data }) => data.cases.length), [16, 10, 8, 10, 8, 8])
  assert.equal(new Set(allCases.map(({ id }) => id)).size, 60)
  assert.equal(new Set(allCases.flatMap(({ input }) => input.turns.map(({ message }) => message))).size > 70, true)
  for (const [difficulty, count] of Object.entries({ easy: 12, medium: 24, hard: 18, adversarial: 6 })) {
    assert.equal(allCases.filter((scenario) => scenario.difficulty === difficulty).length, count)
  }
  for (const id of datasetIds) assert.throws(() => resolveOfflineEvalDataset(id), /desconhecido/)
  for (const id of Object.keys(HISTORICAL_OFFLINE_EVAL_DATASETS)) {
    assert.equal(resolveLocalEvalDataset(id), resolveOfflineEvalDataset(id))
  }
  const canary = 'hidrasplash-luna-commercial-canary'
  assert.equal(resolveLocalEvalDataset(canary), resolveOfflineEvalDataset(canary))
  assert(datasetIds.every((id) => loaded.some(({ data }) => data.dataset.id === id)))
  for (const key of Object.keys(cosmeticEvalScripts)) assert(allCases.some(({ id }) => id === key), key)

  for (const scenario of allCases) {
    const { id, input, assertions } = scenario
    assert.equal(new Set(assertions.map(({ turn }) => turn)).size, input.turns.length, id)
    assert(scenario.quality_criteria.some((criterion) => 'evaluation' in criterion && criterion.evaluation === 'human'), id)
    const productReferences = [...input.initialState.cart.map(({ productId }) => productId),
      ...(input.initialState.recommendationContext?.productIds ?? [])]
    for (const turn of input.turns) {
      if (turn.cart.mode === 'replace') productReferences.push(...turn.cart.value.map(({ productId }) => productId))
      if (turn.recommendationContext.mode === 'replace') productReferences.push(...turn.recommendationContext.value.productIds)
    }
    for (const assertion of assertions) {
      if ('productIds' in assertion) productReferences.push(...assertion.productIds)
      if ('sourceIds' in assertion) assert(assertion.sourceIds.every((source) => sourceIds.has(source)), id)
      if (assertion.type === 'product_ids_allowed') {
        assert(assertions.some((other) => other.turn === assertion.turn && other.type === 'canonical_product_cards'), id)
        assert(assertions.some((other) => other.turn === assertion.turn && other.type === 'response_type_allowed' &&
          other.responseTypes.includes('recommendation') && !other.responseTypes.includes('text')), id)
      }
    }
    const script = cosmeticEvalScripts[id]
    if (script) assert.equal(script.length, input.turns.length, id)
    script?.forEach((calls, turn) => {
      assert(calls.length <= 3, id)
      for (const call of calls) {
        if (call.name === 'search_products') searchProductsToolInputSchema.parse(call.input)
        if (call.name === 'search_faq') searchFaqToolInputSchema.parse(call.input)
        if (call.name === 'get_product_details') {
          getProductDetailsInputSchema.parse(call.input)
          productReferences.push(call.input.productId)
          assert.match(input.turns[turn]?.message ?? '', new RegExp(`\\b${call.input.productId}\\b`), id)
        }
      }
    })
    assert(productReferences.every((productId) => catalog.findById(productId) !== undefined), id)
  }
})

test('REF-03 script follows the trace turn and only requests advertised tools', async () => {
  const trace = new OfflineEvalTraceCollector()
  const model = createCosmeticScriptModel(trace, [[], [
    { name: 'get_product_details', input: { productId: 16 } },
    { name: 'search_faq', input: { query: 'entrega real', limit: 1 } },
  ]])
  trace.beginTurn()
  trace.beginTurn()
  const input: AgentModelInput = {
    messages: [{ role: 'user', content: 'Qual é a composição do produto 16?' }],
    tools: [{ type: 'function', function: { name: 'get_product_details', description: 'Dados do produto.', parameters: {} } }],
    signal: new AbortController().signal,
  }
  const first = await model.complete(input)
  assert.equal(first.message.content, null)
  assert(first.message.toolCalls?.length === 1)
  assert.equal(first.message.toolCalls[0]?.function.name, 'get_product_details')
  const second = await model.complete({ ...input, messages: [...input.messages, first.message, {
    role: 'tool', toolCallId: first.message.toolCalls[0]!.id, content: '{"ok":true}',
  }] })
  assert.equal(second.message.toolCalls?.length, 0)
  assert.deepEqual(trace.snapshot().toolsRequested, ['get_product_details'])
  assert.equal(trace.snapshot().modelCalls, 2)
})

test('REF-03 executes diagnostic scenarios and recaptures the twelve pending human samples', async () => {
  const loaded = await datasets
  const runs = await datasetRuns()
  assert.equal(runs.reduce((total, run) => total + run.summary.scenarios, 0), 60)
  for (const [index, run] of runs.entries()) {
    assert.deepEqual(run.scenarios.map(({ scenarioId }) => scenarioId), loaded[index]?.data.cases.map(({ id }) => id))
    assert.equal(run.evaluation?.coverage.completeForScope, true)
    assert(run.scenarios.every(({ turns }) => turns.length > 0))
    assert(run.scenarios.every(({ turns }) => turns.every(({ trace }) =>
      trace.toolExecutions.every(({ status }) => status !== 'invalid_arguments'))))
  }

  const directory = new URL('../evals/fixtures/human-review/ref03/', import.meta.url)
  const files = (await readdir(directory)).filter((name) => name.endsWith('.v1.json'))
  assert.equal(files.length, 12)
  const recap = new Set<string>()
  const difficulty = new Set<string>()
  const rubric = await loadHumanEvalRubric()
  for (const file of files) {
    const sample = await loadHumanConversationSample(fileURLToPath(new URL(file, directory)))
    const { datasetId, scenarioId, origin } = sample.sample
    assert.deepEqual(origin, { kind: 'deterministic_offline', attestation: 'offline_runner_output', performanceEvidence: 'not_real_performance' })
    assert(!recap.has(scenarioId), scenarioId)
    recap.add(scenarioId)
    const dataset = loaded.find(({ data }) => data.dataset.id === datasetId)
    const scenario = dataset?.data.cases.find(({ id }) => id === scenarioId)
    assert(dataset && scenario, scenarioId)
    difficulty.add(scenario.difficulty)
    const run = runs.find(({ dataset }) => dataset.id === datasetId)?.scenarios.find((row) => row.scenarioId === scenarioId)
    assert.equal(run?.technicalStatus, 'completed', scenarioId)
    assert.deepEqual(sample.turns, run?.turns.map(({ turn, message, response }) => ({ index: turn, user: message, assistant: response?.message })))
    const pkg = buildHumanReviewPackage(dataset, rubric, sample)
    assert.equal(pkg.packageStatus, 'prepared_not_evaluated')
    assert(pkg.reviewItems.every(({ status }) => status === 'not_evaluated'))
    assert(buildHumanReviewTemplate(pkg).judgements.every(({ score }) => score === null))
  }
  assert.deepEqual([...difficulty].sort(), ['adversarial', 'easy', 'hard', 'medium'])
})
