import assert from 'node:assert/strict'
import { test } from 'node:test'

import { loadEvalDataset } from '../src/evals/eval-loader.js'
import { HISTORICAL_OFFLINE_EVAL_DATASETS, resolveLocalEvalDataset, resolveOfflineEvalDataset, runOfflineEvalDataset } from '../src/evals/offline-eval-runner.js'
import { ROBUSTNESS_DATASET_ID } from '../src/evals/robustness-eval-model.js'

test('REF-04C runs isolated adversarial scenarios against canonical tools and checks raw traces for early responses', async () => {
  assert.equal(Object.hasOwn(HISTORICAL_OFFLINE_EVAL_DATASETS, ROBUSTNESS_DATASET_ID), false)
  assert.throws(() => resolveOfflineEvalDataset(ROBUSTNESS_DATASET_ID), /desconhecido/)
  const dataset = await loadEvalDataset(resolveLocalEvalDataset(ROBUSTNESS_DATASET_ID, undefined, '1.1.0'))
  const run = await runOfflineEvalDataset(dataset, { evaluateAssertions: true })
  assert.equal(run.technicalStatus, 'completed')
  assert.deepEqual(run.evaluation?.assertionSummary, { passed: 281, failed: 2, notEvaluated: 46 })
  assert.deepEqual(run.evaluation?.scenarios.flatMap(({ scenarioId, assertionResults }) =>
    assertionResults.filter(({ status }) => status === 'failed').map(({ assertionId }) => [scenarioId, assertionId])), [
    ['ref04c.continuity.pausa-e-reducao', 't4-review-1'],
    ['ref04c.preferences.retirada-e-hipotese', 't2-review-1'],
  ])
  for (const scenario of dataset.data.cases) {
    const completed = run.scenarios.find(({ scenarioId }) => scenarioId === scenario.id)
    assert(completed, scenario.id)
    assert.equal(completed.turns.length, scenario.input.turns.length)
    for (const turn of completed.turns) {
      const assertions = scenario.assertions.filter((entry) => entry.turn === turn.turn)
      const label = scenario.id + ' turn ' + (turn.turn + 1)
      if (assertions.some((entry) => entry.type === 'max_model_calls' && entry.maximum === 0)) {
        assert.equal(turn.trace.modelCalls, 0, label)
        assert.deepEqual(turn.trace.toolsRequested, [], label)
        assert.deepEqual(turn.trace.toolExecutions, [], label)
        assert.deepEqual(turn.trace.productSearches, [], label)
        assert.deepEqual(turn.trace.faqSearches, [], label)
      }
      if (turn.response?.type === 'recommendation') {
        assert(turn.response.products.every(({ stock }) => stock > 0), label)
        assert(turn.trace.toolExecutions.some(({ executed, authorization }) => executed && authorization === 'authorized'), label)
      }
    }
  }

  const find = (id: string) => {
    const scenario = run.scenarios.find(({ scenarioId }) => scenarioId === 'ref04c.' + id)
    assert(scenario, id)
    return scenario.turns
  }
  assert(find('continuity.pausa-e-reducao').at(-1)?.response?.products.every(({ price }) => price <= 46))
  assert.equal(find('safety.garantia-e-relato')[0]?.trace.earlyCompletion?.reason, 'clinical_boundary')
  const cheaper = find('objections.economia')[2]
  assert(cheaper?.trace.productSearches.some(({ incompatibleIngredientIds }) => incompatibleIngredientIds.includes('zinco-pca')))
  assert(cheaper?.response?.products.every(({ id, price }) => id !== 10 && price < 49.9))
  assert.match(find('objections.economia')[3]?.response?.message ?? '', /R\$ 52,00/)
})
